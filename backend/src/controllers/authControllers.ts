import type { Request, Response } from "express";
import crypto from "crypto";
import UserModel, { OFFICE_ROLES, FIELD_ROLES, type IUser } from "../models/userModel.js";
import { AUTH_COOKIE } from "../middlewares/authMiddleware.js";
import { sendSms } from "../utils/sendSms.js";

type Portal = "office" | "field";

// "Keep session active (12h)" ticked vs not
const SESSION = {
  long: { jwt: "12h", ms: 12 * 60 * 60 * 1000 },
  short: { jwt: "2h", ms: 2 * 60 * 60 * 1000 },
} as const;

const OTP_LIFETIME_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_GAP_MS = 60 * 1000; // 1 OTP per minute per number

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
};

// ---------- helpers ----------

const normalizePhone = (phone: string): string => phone.trim().replace(/[\s-]/g, "");

const hashOtp = (otp: string): string => crypto.createHash("sha256").update(otp).digest("hex");

const isPortal = (value: unknown): value is Portal => value === "office" || value === "field";

const isRoleAllowedOnPortal = (user: IUser, portal: Portal): boolean =>
  portal === "office" ? OFFICE_ROLES.includes(user.role) : FIELD_ROLES.includes(user.role);

const wrongPortalMessage = (portal: Portal): string =>
  `Your account can't use this portal. Please sign in through ${portal === "office" ? "Field" : "Office"}.`;

// Creates the JWT, saves lastLoginAt and sets the cookie
const sendAuthCookie = async (res: Response, user: IUser, rememberMe: boolean): Promise<void> => {
  const session = rememberMe ? SESSION.long : SESSION.short;
  const token = user.createJWT(session.jwt);

  user.lastLoginAt = new Date();
  await user.save();

  res.cookie(AUTH_COOKIE, token, { ...cookieOptions, maxAge: session.ms });
};

const serverError = (res: Response, where: string, error: unknown): Response => {
  console.error(`${where} error:`, error);
  return res.status(500).json({ message: "Something went wrong. Please try again." });
};

// ---------- POST /api/v1/auth/login ----------
// Body: { identifier, password, portal, rememberMe }

export const login = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { identifier, password, portal, rememberMe } = req.body ?? {};

    if (typeof identifier !== "string" || typeof password !== "string" || !identifier || !password) {
      return res.status(400).json({ message: "Email/phone and password are required" });
    }
    if (!isPortal(portal)) {
      return res.status(400).json({ message: "Portal must be 'office' or 'field'" });
    }

    // An "@" means email, anything else is a phone number
    const value = identifier.trim();
    const query = value.includes("@") ? { email: value.toLowerCase() } : { phoneNumber: normalizePhone(value) };
    const user = await UserModel.findOne(query).select("+password");

    // Same message for every failure, so nobody can tell which part was wrong
    if (!user || !user.isActive || !(await user.comparePassword(password))) {
      return res.status(401).json({ message: "Invalid credentials" });
    }
    if (!isRoleAllowedOnPortal(user, portal)) {
      return res.status(403).json({ message: wrongPortalMessage(portal) });
    }

    await sendAuthCookie(res, user, rememberMe === true);
    return res.status(200).json({ message: "Logged in successfully", user });
  } catch (error) {
    return serverError(res, "Login", error);
  }
};

// ---------- POST /api/v1/auth/otp/send ----------
// Body: { phoneNumber }

export const sendOtp = async (req: Request, res: Response): Promise<Response> => {
  // Same reply whether or not the number has an account
  const reply = { message: "If this number is registered, an OTP has been sent." };

  try {
    const { phoneNumber } = req.body ?? {};
    if (typeof phoneNumber !== "string" || !phoneNumber) {
      return res.status(400).json({ message: "Phone number is required" });
    }

    const phone = normalizePhone(phoneNumber);
    const user = await UserModel.findOne({ phoneNumber: phone }).select("+otpExpiresAt");
    if (!user || !user.isActive) return res.status(200).json(reply);

    // Skip if an OTP was sent less than a minute ago
    const lastSentAt = user.otpExpiresAt ? user.otpExpiresAt.getTime() - OTP_LIFETIME_MS : 0;
    if (Date.now() - lastSentAt < OTP_RESEND_GAP_MS) return res.status(200).json(reply);

    const otp = crypto.randomInt(100000, 1000000).toString();
    user.otp = hashOtp(otp);
    user.otpExpiresAt = new Date(Date.now() + OTP_LIFETIME_MS);
    await user.save();

    await sendSms(phone, `Your HYPEDIN Ops login code is ${otp}. It expires in 5 minutes.`);
    return res.status(200).json(reply);
  } catch (error) {
    return serverError(res, "Send OTP", error);
  }
};

// ---------- POST /api/v1/auth/otp/verify ----------
// Body: { phoneNumber, otp, portal, rememberMe }

export const verifyOtp = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { phoneNumber, otp, portal, rememberMe } = req.body ?? {};

    if (typeof phoneNumber !== "string" || typeof otp !== "string" || !phoneNumber || !otp) {
      return res.status(400).json({ message: "Phone number and OTP are required" });
    }
    if (!isPortal(portal)) {
      return res.status(400).json({ message: "Portal must be 'office' or 'field'" });
    }

    const user = await UserModel.findOne({ phoneNumber: normalizePhone(phoneNumber) }).select(
      "+otp +otpExpiresAt"
    );

    const expected = user?.otp ? Buffer.from(user.otp) : null;
    const received = Buffer.from(hashOtp(otp.trim()));
    const isValid =
      !!user &&
      user.isActive &&
      !!expected &&
      expected.length === received.length &&
      crypto.timingSafeEqual(expected, received) &&
      !!user.otpExpiresAt &&
      user.otpExpiresAt.getTime() > Date.now();

    if (!user || !isValid) {
      return res.status(401).json({ message: "Invalid or expired OTP" });
    }
    if (!isRoleAllowedOnPortal(user, portal)) {
      return res.status(403).json({ message: wrongPortalMessage(portal) });
    }

    // An OTP works only once
    user.set({ otp: undefined, otpExpiresAt: undefined });

    await sendAuthCookie(res, user, rememberMe === true); // also saves the cleared OTP
    return res.status(200).json({ message: "Logged in successfully", user });
  } catch (error) {
    return serverError(res, "Verify OTP", error);
  }
};

// ---------- GET /api/v1/auth/me ----------  (needs authenticate)

export const getMe = async (req: Request, res: Response): Promise<Response> => {
  try {
    const user = await UserModel.findById(req.user?.userId);
    if (!user || !user.isActive) {
      res.clearCookie(AUTH_COOKIE, cookieOptions);
      return res.status(401).json({ message: "Please sign in" });
    }
    return res.status(200).json({ user });
  } catch (error) {
    return serverError(res, "Get me", error);
  }
};

// ---------- POST /api/v1/auth/logout ----------

export const logout = (_req: Request, res: Response): Response => {
  res.clearCookie(AUTH_COOKIE, cookieOptions);
  return res.status(200).json({ message: "Logged out" });
};

// ---------- PATCH /api/v1/auth/change-password ----------  (needs authenticate)
// Body: { currentPassword, newPassword }

export const changePassword = async (req: Request, res: Response): Promise<Response> => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};

    if (typeof currentPassword !== "string" || typeof newPassword !== "string" || !currentPassword) {
      return res.status(400).json({ message: "Current and new password are required" });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: "New password must be at least 6 characters" });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ message: "New password must be different from the current one" });
    }

    const user = await UserModel.findById(req.user?.userId).select("+password");
    if (!user || !user.isActive) return res.status(401).json({ message: "Please sign in" });

    if (!(await user.comparePassword(currentPassword))) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    user.password = newPassword; // hashed by the pre-save hook
    await user.save();

    return res.status(200).json({ message: "Password changed" });
  } catch (error) {
    return serverError(res, "Change password", error);
  }
};