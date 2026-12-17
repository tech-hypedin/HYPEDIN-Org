import type { Request, Response, NextFunction } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import UserModel, { type UserRole } from "../models/userModel.js";

export const AUTH_COOKIE = "token";

export interface AuthUser {
  userId: string;
  role: UserRole;
}

// Adds req.user to Express's Request type
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

// Checks the login cookie, then checks the account still exists and is active.
// Uses the role from the database, so a role change or a block takes effect at once.
export const authenticate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const token: string | undefined = req.cookies?.[AUTH_COOKIE];

  if (!token) {
    res.status(401).json({ message: "Please sign in" });
    return;
  }

  let payload: JwtPayload & { userId?: string };
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET!) as JwtPayload & { userId?: string };
  } catch {
    res.status(401).json({ message: "Session expired. Please sign in again." });
    return;
  }

  try {
    const user = await UserModel.findById(payload.userId).select("role isActive").lean();
    if (!user || !user.isActive) {
      res.status(401).json({ message: "Your account is blocked or no longer exists" });
      return;
    }
    req.user = { userId: String(user._id), role: user.role };
    next();
  } catch (error) {
    next(error);
  }
};

// Use after authenticate, e.g. authorize("Admin", "Manager")
export const authorize =
  (...roles: UserRole[]) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: "You don't have access to this" });
      return;
    }
    next();
  };