import { Router } from "express";
import {
  listUsers,
  listManagers,
  getUser,
  createUser,
  updateUser,
  setUserActive,
  resetUserPassword,
  updateMe,
} from "../controllers/userControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

router.use(authenticate);

// Office users editing their own profile (must come before /:id)
router.patch("/me", authorize("Admin", "Manager"), updateMe);

// Everything else is Admin only
router.use(authorize("Admin"));

router.get("/managers", listManagers);
router.get("/", listUsers);
router.get("/:id", getUser);
router.post("/", createUser);
router.patch("/:id", updateUser);
router.patch("/:id/status", setUserActive);
router.patch("/:id/reset-password", resetUserPassword);

export default router;