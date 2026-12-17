import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";

const getKey = (): Buffer => {
  const hex = process.env.PAYOUT_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("PAYOUT_ENCRYPTION_KEY must be set to 64 hex characters (32 bytes)");
  }
  return Buffer.from(hex, "hex");
};

// "123456789012" -> "iv:tag:data" (all hex)
export const encrypt = (plainText: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(), iv);
  const data = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${data.toString("hex")}`;
};

export const decrypt = (payload: string): string => {
  const [ivHex, tagHex, dataHex] = payload.split(":");
  if (!ivHex || !tagHex || !dataHex) throw new Error("Invalid encrypted value");

  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
};

// "rohan.k@ybl" -> "rohan•••@ybl" (as on the Payments screen)
export const maskUpi = (upiId: string): string => {
  const [handle = "", bank = ""] = upiId.split("@");
  return `${handle.slice(0, Math.min(5, handle.length))}•••@${bank}`;
};