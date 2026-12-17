import type { Response } from "express";
import mongoose from "mongoose";

// A query value as a trimmed string, or undefined
export const queryString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

// A body value as a trimmed, non-empty string, or null
export const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

// Makes user text safe to use inside a RegExp
export const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ?page=2&limit=20 -> { page, limit, skip }, with a max page size
export const parsePagination = (
  query: Record<string, unknown>,
  defaultLimit = 20,
  maxLimit = 100
): { page: number; limit: number; skip: number } => {
  const page = Math.max(1, Number.parseInt(queryString(query.page) ?? "1", 10) || 1);
  const limit = Math.min(
    maxLimit,
    Math.max(1, Number.parseInt(queryString(query.limit) ?? String(defaultLimit), 10) || defaultLimit)
  );
  return { page, limit, skip: (page - 1) * limit };
};

// Accepts a number or a numeric string; returns null if it isn't a number in range
export const parseNumberInRange = (value: unknown, min: number, max: number): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

// ["Red Bull", " red bull ", "Nothing"] -> ["Red Bull", "Nothing"]
export const parseUniqueStrings = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return null;

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value as string[]) {
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
};

export const isValidId = (id: unknown): id is string => typeof id === "string" && mongoose.isValidObjectId(id);

// Turns Mongoose errors into clear replies; anything else is a 500
export const handleControllerError = (
  res: Response,
  where: string,
  error: unknown,
  duplicateMessage = "This record already exists"
): Response => {
  if (error instanceof mongoose.Error.ValidationError) {
    const first = Object.values(error.errors)[0];
    return res.status(400).json({ message: first?.message ?? "Invalid data" });
  }
  if (error instanceof mongoose.Error.CastError) {
    return res.status(400).json({ message: `Invalid value for ${error.path}` });
  }
  if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
    return res.status(409).json({ message: duplicateMessage });
  }
  console.error(`${where} error:`, error);
  return res.status(500).json({ message: "Something went wrong. Please try again." });
};

// "+91 98204-11290" -> "+919820411290"
export const normalizePhone = (phone: string): string => phone.trim().replace(/[\s()-]/g, "");

export const isValidPhone = (phone: string): boolean => /^\+?\d{10,13}$/.test(phone);

export const isValidEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);