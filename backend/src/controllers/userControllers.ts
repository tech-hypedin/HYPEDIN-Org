import type { Request, Response } from "express";
import UserModel, { OFFICE_ROLES, USER_ROLES, type IUser, type UserRole } from "../models/userModel.js";
import {
  queryString,
  nonEmptyString,
  escapeRegex,
  parsePagination,
  isValidId,
  handleControllerError,
} from "../utils/requestHelpers.js";
import { parsePhone, parseEmail } from "../utils/fieldProfileHelpers.js";

const DUPLICATE_MESSAGE = "A user with this email or phone number already exists";
const MIN_PASSWORD = 6;

// ---------- helpers ----------

const isUserRole = (value: unknown): value is UserRole => USER_ROLES.includes(value as UserRole);
const isOfficeRole = (value: unknown): value is UserRole => OFFICE_ROLES.includes(value as UserRole);

const notFound = (res: Response): Response => res.status(404).json({ message: "User not found" });

const findUser = (id: unknown) => (isValidId(id) ? UserModel.findById(id) : null);

// POCs, volunteers and vendors are managed from their own pages, so their
// name, email and phone stay the same as their profile record
const fieldUserMessage = (user: IUser) => ({
  message: `${user.name} is a ${user.role}. Edit them from the ${user.role === "POC" ? "POC Directory" : `${user.role}s`} page.`,
});

// Would this change leave nobody able to sign in as Admin?
const isLastActiveAdmin = async (user: IUser): Promise<boolean> => {
  if (user.role !== "Admin" || !user.isActive) return false;
  const otherAdmins = await UserModel.countDocuments({ _id: { $ne: user._id }, role: "Admin", isActive: true });
  return otherAdmins === 0;
};

// ---------- GET /api/v1/users ----------
// Query: ?role=Manager&isActive=true&search=aarav&page=1&limit=20

export const listUsers = async (req: Request, res: Response): Promise<Response> => {
  try {
    const filter: Record<string, unknown> = {};

    const role = queryString(req.query.role);
    if (role) {
      if (!isUserRole(role)) return res.status(400).json({ message: `Role must be one of: ${USER_ROLES.join(", ")}` });
      filter.role = role;
    }

    const isActive = queryString(req.query.isActive);
    if (isActive === "true" || isActive === "false") filter.isActive = isActive === "true";

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { email: pattern }, { phoneNumber: pattern }];
    }

    const { page, limit, skip } = parsePagination(req.query);

    const [users, total] = await Promise.all([
      UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      UserModel.countDocuments(filter),
    ]);

    return res.status(200).json({
      users,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List users", error);
  }
};

// ---------- GET /api/v1/users/managers ----------
// Active managers, for the "Managers" picker on campaigns

export const listManagers = async (_req: Request, res: Response): Promise<Response> => {
  try {
    const managers = await UserModel.find({ role: "Manager", isActive: true }).select("name email").sort({ name: 1 });
    return res.status(200).json({ managers });
  } catch (error) {
    return handleControllerError(res, "List managers", error);
  }
};

// ---------- GET /api/v1/users/:id ----------

export const getUser = async (req: Request, res: Response): Promise<Response> => {
  try {
    const user = await findUser(req.params.id)?.populate("profile");
    if (!user) return notFound(res);
    return res.status(200).json({ user });
  } catch (error) {
    return handleControllerError(res, "Get user", error);
  }
};

// ---------- POST /api/v1/users ----------
// Body: { name, email, phoneNumber, role: "Admin" | "Manager", password }
// Field users (POC, Volunteer, Vendor) are created from their own pages instead.

export const createUser = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};

    const name = nonEmptyString(body.name);
    if (!name) return res.status(400).json({ message: "Name is required" });

    const email = parseEmail(body.email);
    if (!email) return res.status(400).json({ message: "A valid email is required" });

    const phoneNumber = parsePhone(body.phoneNumber);
    if (!phoneNumber) return res.status(400).json({ message: "A valid phone number is required" });

    if (!isOfficeRole(body.role)) {
      return res.status(400).json({
        message: "Role must be Admin or Manager. Add POCs, volunteers and vendors from their own pages.",
      });
    }

    if (typeof body.password !== "string" || body.password.length < MIN_PASSWORD) {
      return res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD} characters` });
    }

    // Plain password: the model's pre-save hook hashes it
    const user = await UserModel.create({ name, email, phoneNumber, role: body.role, password: body.password });
    return res.status(201).json({ message: `${body.role} added. Share the password with them privately.`, user });
  } catch (error) {
    return handleControllerError(res, "Create user", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/users/:id ----------
// Body: any of { name, email, phoneNumber, role } (office users only)

export const updateUser = async (req: Request, res: Response): Promise<Response> => {
  try {
    const user = await findUser(req.params.id);
    if (!user) return notFound(res);
    if (!isOfficeRole(user.role)) return res.status(400).json(fieldUserMessage(user));

    const body = req.body ?? {};

    if (body.name !== undefined) {
      const name = nonEmptyString(body.name);
      if (!name) return res.status(400).json({ message: "Name can't be empty" });
      user.name = name;
    }

    if (body.email !== undefined) {
      const email = parseEmail(body.email);
      if (!email) return res.status(400).json({ message: "Invalid email" });
      user.email = email;
    }

    if (body.phoneNumber !== undefined) {
      const phone = parsePhone(body.phoneNumber);
      if (!phone) return res.status(400).json({ message: "Invalid phone number" });
      user.phoneNumber = phone;
    }

    if (body.role !== undefined && body.role !== user.role) {
      if (!isOfficeRole(body.role)) return res.status(400).json({ message: "Role must be Admin or Manager" });
      if (String(user._id) === req.user!.userId) {
        return res.status(400).json({ message: "You can't change your own role" });
      }
      if (await isLastActiveAdmin(user)) {
        return res.status(400).json({ message: "This is the only active Admin. Make someone else an Admin first." });
      }
      user.role = body.role;
    }

    await user.save();
    return res.status(200).json({ message: "User updated", user });
  } catch (error) {
    return handleControllerError(res, "Update user", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/users/:id/status ----------
// Body: { isActive: true | false }. Blocking takes effect on their next request.

export const setUserActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { isActive } = req.body ?? {};
    if (typeof isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });

    const user = await findUser(req.params.id);
    if (!user) return notFound(res);

    if (!isActive) {
      if (String(user._id) === req.user!.userId) {
        return res.status(400).json({ message: "You can't block your own account" });
      }
      if (await isLastActiveAdmin(user)) {
        return res.status(400).json({ message: "This is the only active Admin and can't be blocked" });
      }
    }

    user.isActive = isActive;
    await user.save();

    return res.status(200).json({ message: isActive ? "User unblocked" : "User blocked", user });
  } catch (error) {
    return handleControllerError(res, "User status", error);
  }
};

// ---------- PATCH /api/v1/users/:id/reset-password ----------
// Body: { newPassword } (office users only; field users sign in with OTP)

export const resetUserPassword = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { newPassword } = req.body ?? {};
    if (typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD) {
      return res.status(400).json({ message: `New password must be at least ${MIN_PASSWORD} characters` });
    }

    const user = await findUser(req.params.id);
    if (!user) return notFound(res);
    if (!isOfficeRole(user.role)) {
      return res.status(400).json({ message: "Field users sign in with OTP, so they don't need a password" });
    }

    user.password = newPassword; // hashed by the pre-save hook
    await user.save();

    return res.status(200).json({ message: "Password reset. Share the new password with them privately." });
  } catch (error) {
    return handleControllerError(res, "Reset password", error);
  }
};

// ---------- PATCH /api/v1/users/me ----------
// Body: any of { name, phoneNumber } (office users; email and role are changed by an Admin)

export const updateMe = async (req: Request, res: Response): Promise<Response> => {
  try {
    const user = await UserModel.findById(req.user!.userId);
    if (!user) return notFound(res);

    const body = req.body ?? {};
    if (body.email !== undefined || body.role !== undefined) {
      return res.status(400).json({ message: "Ask an Admin to change your email or role" });
    }

    if (body.name !== undefined) {
      const name = nonEmptyString(body.name);
      if (!name) return res.status(400).json({ message: "Name can't be empty" });
      user.name = name;
    }

    if (body.phoneNumber !== undefined) {
      const phone = parsePhone(body.phoneNumber);
      if (!phone) return res.status(400).json({ message: "Invalid phone number" });
      user.phoneNumber = phone;
    }

    await user.save();
    return res.status(200).json({ message: "Profile updated", user });
  } catch (error) {
    return handleControllerError(res, "Update profile", error, DUPLICATE_MESSAGE);
  }
};