import "dotenv/config";
import http from "node:http";
import { auth, drive } from "@googleapis/drive";

// One-time Google Drive helper for proof storage.
//
//   npx tsx src/scripts/googleDrive.ts connect
//     Option B (any Google account): opens Google sign-in, then prints
//     GOOGLE_REFRESH_TOKEN and GOOGLE_DRIVE_FOLDER_ID to paste into .env.
//
//   npx tsx src/scripts/googleDrive.ts check
//     Uploads a tiny test file with the settings in .env, reads it back, then trashes it.

const SCOPE = "https://www.googleapis.com/auth/drive.file"; // only files this app creates
const FOLDER_NAME = "HYPEDIN Proofs";

const connect = async (): Promise<void> => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Put GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first");

  // Google sends the browser back to this little local server with a one-time code.
  // Works with a "Desktop app" client, and with a "Web application" client that lists
  // http://localhost:53682 under Authorized redirect URIs.
  const port = Number(process.env.GOOGLE_OAUTH_REDIRECT_PORT ?? 53682);
  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", (error) => reject(new Error(`Port ${port} is busy (${error.message}). Close what uses it and try again.`)));
    server.listen(port, resolve); // all local addresses, so "localhost" works on both IPv4 and IPv6
  });
  const redirectUri = `http://localhost:${port}`;
  const oauth = new auth.OAuth2(clientId, clientSecret, redirectUri);

  const url = oauth.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: [SCOPE] });
  console.log("\n1. Open this link in your browser and sign in with the Google account that should hold the proofs:\n");
  console.log(url, "\n");

  const code = await new Promise<string>((resolve, reject) => {
    server.on("request", (req, res) => {
      const params = new URL(req.url ?? "/", redirectUri).searchParams;
      const error = params.get("error");
      const value = params.get("code");
      res.setHeader("Content-Type", "text/html");
      res.end(value ? "<h2>Connected. You can close this tab and go back to the terminal.</h2>" : `<h2>Failed: ${error ?? "no code"}</h2>`);
      if (value) resolve(value);
      else if (error) reject(new Error(`Google sign-in failed: ${error}`));
    });
  });
  server.close();

  const { tokens } = await oauth.getToken(code);
  if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Remove the app's access at myaccount.google.com/permissions and run this again.");
  oauth.setCredentials(tokens);

  // The app creates its own folder: with the drive.file permission it can only see files it made
  const api = drive({ version: "v3", auth: oauth });
  const folder = await api.files.create({
    requestBody: { name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" },
    fields: "id, webViewLink",
  });

  console.log(`2. Done. A folder "${FOLDER_NAME}" was created in that account's Google Drive:`);
  console.log(`   ${folder.data.webViewLink ?? ""}\n`);
  console.log("3. Add these lines to backend/.env (keep them secret), then restart the backend:\n");
  console.log(`GOOGLE_DRIVE_FOLDER_ID=${folder.data.id ?? ""}`);
  console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
};

const check = async (): Promise<void> => {
  const { storeFile, openStoredFile, deleteStoredFile } = await import("../utils/fileStorage.js");
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");

  const temp = path.join(os.tmpdir(), `drive-check-${Date.now()}.pdf`);
  await fs.writeFile(temp, "%PDF-1.4\n% HYPEDIN storage check\n");

  const stored = await storeFile(temp, `checks/${new Date().toISOString().slice(0, 7)}/storage-check.pdf`, "application/pdf");
  console.log("Uploaded:", stored.fileId);
  console.log("Drive link:", stored.link);

  let size = 0;
  for await (const chunk of await openStoredFile(stored.fileId)) size += (chunk as Buffer).length;
  console.log("Read back:", size, "bytes");

  await deleteStoredFile(stored.fileId);
  console.log("Moved to Drive trash. Google Drive storage is working.");
};

const command = process.argv[2];
const run = command === "connect" ? connect : command === "check" ? check : null;
if (!run) {
  console.log("Usage: npx tsx src/scripts/googleDrive.ts connect | check");
  process.exit(1);
}
run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("\nFailed:", message);
  process.exit(1);
});
