import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import multer from "multer";

// Uploads land in a temp folder first; the controller checks them and then moves them into storage
const TEMP_DIR = path.join(os.tmpdir(), "hypedin-uploads");
fs.mkdirSync(TEMP_DIR, { recursive: true });

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // the largest any proof type allows (videos)

const upload = multer({
  storage: multer.diskStorage({
    destination: TEMP_DIR,
    filename: (_req, _file, cb) => cb(null, crypto.randomBytes(16).toString("hex")),
  }),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 20 },
});

// Accepts one file in the "file" field and turns multer errors into clean 400s
export const uploadSingleFile = (req: Request, res: Response, next: NextFunction): void => {
  upload.single("file")(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const message = error.code === "LIMIT_FILE_SIZE" ? "File is too large (max 100 MB)" : "Invalid upload. Send one file in the \"file\" field.";
      res.status(400).json({ message });
      return;
    }
    next(error);
  });
};
