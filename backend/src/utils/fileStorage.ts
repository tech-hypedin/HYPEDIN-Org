import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { Readable } from "node:stream";
import { auth, drive, type drive_v3 } from "@googleapis/drive";

// Proof files are stored in Google Drive. Nothing is kept on this server:
// uploads arrive in the OS temp folder, are checked, sent to Drive, then deleted.
//
// .env:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN  (required)
//   GOOGLE_DRIVE_FOLDER_ID  (optional: without it a "HYPEDIN Proofs" folder is found or created)

const FOLDER_MIME = "application/vnd.google-apps.folder";
const ROOT_FOLDER_NAME = "HYPEDIN Proofs";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "application/pdf": ".pdf",
};

export interface StoredFile {
  fileId: string; // Google Drive file id (used to read and delete it)
  link: string; // Google Drive link to open it (only for people the file is shared with)
}

// ---------- Drive client ----------

let driveClient: drive_v3.Drive | undefined;

const getDrive = (): drive_v3.Drive => {
  if (driveClient) return driveClient;
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REFRESH_TOKEN: refreshToken } = process.env;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Google Drive is not configured: set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN in .env");
  }
  const oauth = new auth.OAuth2(clientId, clientSecret);
  oauth.setCredentials({ refresh_token: refreshToken }); // access tokens are refreshed automatically
  driveClient = drive({ version: "v3", auth: oauth });
  return driveClient;
};

// ---------- folders ----------

// Folder lookups are cached (as promises, so two uploads at once don't create the same folder twice)
const folderCache = new Map<string, Promise<string>>();

const cachedFolder = (cacheKey: string, load: () => Promise<string>): Promise<string> => {
  const cached = folderCache.get(cacheKey);
  if (cached) return cached;
  const promise = load();
  folderCache.set(cacheKey, promise);
  promise.catch(() => folderCache.delete(cacheKey)); // try again next time if it failed
  return promise;
};

const findOrCreateFolder = (parentId: string, name: string): Promise<string> =>
  cachedFolder(`${parentId}/${name}`, async () => {
    const api = getDrive();
    const safeName = name.replace(/['\\]/g, "");
    const found = await api.files.list({
      q: `name = '${safeName}' and '${parentId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: "files(id)",
      pageSize: 1,
    });
    const existing = found.data.files?.[0]?.id;
    if (existing) return existing;

    const created = await api.files.create({
      requestBody: { name: safeName, mimeType: FOLDER_MIME, parents: [parentId] },
      fields: "id",
    });
    if (!created.data.id) throw new Error("Google Drive did not return a folder id");
    return created.data.id;
  });

const rootFolderId = (): Promise<string> => {
  const fromEnv = process.env.GOOGLE_DRIVE_FOLDER_ID?.trim();
  return fromEnv ? Promise.resolve(fromEnv) : findOrCreateFolder("root", ROOT_FOLDER_NAME);
};

// ---------- what the rest of the app uses ----------

// A Drive path for a new file, like "proofs/2026-12/9f2c...e1.jpg"
export const newStoragePath = (folder: string, mimeType: string): string => {
  const month = new Date().toISOString().slice(0, 7);
  const name = crypto.randomBytes(16).toString("hex") + (EXTENSIONS[mimeType] ?? "");
  return path.posix.join(folder, month, name);
};

// Uploads a checked temp file to Drive under storagePath, then deletes the temp file
export const storeFile = async (tempPath: string, storagePath: string, mimeType: string): Promise<StoredFile> => {
  const parts = storagePath.split("/"); // ["proofs", "2026-12", "<name>.jpg"]
  const fileName = parts.pop() ?? storagePath;

  let parentId = await rootFolderId();
  for (const folder of parts) parentId = await findOrCreateFolder(parentId, folder);

  const created = await getDrive().files.create({
    requestBody: { name: fileName, parents: [parentId], mimeType },
    media: { mimeType, body: fs.createReadStream(tempPath) },
    fields: "id, webViewLink",
  });
  const fileId = created.data.id;
  if (!fileId) throw new Error("Google Drive did not return a file id");

  await discardTempFile(tempPath);
  return { fileId, link: created.data.webViewLink ?? `https://drive.google.com/file/d/${fileId}/view` };
};

// Streams a file's contents from Drive
export const openStoredFile = async (fileId: string): Promise<Readable> => {
  const res = await getDrive().files.get({ fileId, alt: "media" }, { responseType: "stream" });
  return res.data;
};

// Moves a file to the Drive trash (recoverable there for 30 days)
export const deleteStoredFile = async (fileId: string): Promise<void> => {
  await getDrive().files.update({ fileId, requestBody: { trashed: true } });
};

// Deletes a temp file, ignoring errors (used when an upload is rejected)
export const discardTempFile = async (tempPath: string | undefined): Promise<void> => {
  if (tempPath) await fsp.rm(tempPath, { force: true }).catch(() => undefined);
};

// Checks the first bytes of a file really match its claimed type,
// so a renamed .exe can't be uploaded as a "photo"
export const fileMatchesType = async (filePath: string, mimeType: string): Promise<boolean> => {
  const handle = await fsp.open(filePath, "r");
  try {
    const head = Buffer.alloc(16);
    await handle.read(head, 0, 16, 0);
    const ascii = (start: number, end: number) => head.subarray(start, end).toString("latin1");

    switch (mimeType) {
      case "image/jpeg":
        return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      case "image/png":
        return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      case "image/webp":
        return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
      case "image/heic":
      case "video/mp4":
      case "video/quicktime":
        return ascii(4, 8) === "ftyp";
      case "application/pdf":
        return ascii(0, 5) === "%PDF-";
      default:
        return false;
    }
  } finally {
    await handle.close();
  }
};
