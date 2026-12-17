import { Router } from "express";
import {
  listCampuses,
  getCampusStats,
  getCampusOptions,
  getCampus,
  createCampus,
  updateCampus,
  setCampusVerified,
  setCampusActive,
} from "../controllers/campusControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Every campus route needs a logged-in Admin or Manager
router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/stats", getCampusStats);
router.get("/options", getCampusOptions);

router.get("/", listCampuses);
router.get("/:id", getCampus);
router.post("/", createCampus);
router.patch("/:id", updateCampus);

router.patch("/:id/verify", authorize("Admin"), setCampusVerified);
router.patch("/:id/status", authorize("Admin"), setCampusActive);

export default router;