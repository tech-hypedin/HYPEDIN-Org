import { Router } from "express";
import rateLimit from "express-rate-limit";
import { login, sendOtp, verifyOtp, getMe, logout, changePassword } from "../controllers/authControllers.js";
import { authenticate } from "../middlewares/authMiddleware.js";

const router = Router();

// Max attempts per IP in 15 minutes
const limit = (max: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    message: { message: "Too many attempts. Please try again in 15 minutes." },
  });

router.post("/login", limit(10), login);
router.post("/otp/send", limit(5), sendOtp);
router.post("/otp/verify", limit(10), verifyOtp);
router.post("/logout", logout);

router.get("/me", authenticate, getMe);
router.patch("/change-password", authenticate, changePassword);

export default router;