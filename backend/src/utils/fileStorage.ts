import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

// Files are kept on this server's disk under UPLOAD_DIR (default ./uploads).
// To move to S3 / Cloudinary later, only this file needs to change.

export const UPLOAD_ROOT = path.resolve(process.env.UPLOAD_DIR ?? "uploads");

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "application/pdf": ".pdf",
};

// A new random path like "proofs/2026-12/9f2c...e1.jpg" (relative to UPLOAD_ROOT)
export const newStorageKey = (folder: string, mimeType: string): string => {
  const month = new Date().toISOString().slice(0, 7);
  const name = crypto.randomBytes(16).toString("hex") + (EXTENSIONS[mimeType] ?? "");
  return path.posix.join(folder, month, name);
};

// Turns a storage key into a full path, refusing anything that escapes UPLOAD_ROOT
export const resolveStorageKey = (storageKey: string): string => {
  const fullPath = path.resolve(UPLOAD_ROOT, storageKey);
  if (!fullPath.startsWith(UPLOAD_ROOT + path.sep)) throw new Error("Invalid storage key");
  return fullPath;
};

// Moves a temporary upload into place under its storage key
export const storeFile = async (tempPath: string, storageKey: string): Promise<void> => {
  const target = resolveStorageKey(storageKey);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  try {
    await fsp.rename(tempPath, target);
  } catch {
    // rename fails across drives: copy instead
    await fsp.copyFile(tempPath, target);
    await fsp.unlink(tempPath);
  }
};

export const deleteStoredFile = async (storageKey: string): Promise<void> => {
  await fsp.rm(resolveStorageKey(storageKey), { force: true });
};

// Deletes a temp file, ignoring errors (used when an upload is rejected)
export const discardTempFile = async (tempPath: string | undefined): Promise<void> => {
  if (tempPath) await fsp.rm(tempPath, { force: true }).catch(() => undefined);
};

export const openStoredFile = (storageKey: string): fs.ReadStream => fs.createReadStream(resolveStorageKey(storageKey));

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
