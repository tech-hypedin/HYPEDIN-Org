import { Router } from "express";
import {
  listAssignments,
  getCrewSummary,
  getAssignment,
  createAssignment,
  updateAssignment,
  updateAssignmentStatus,
  rateAssignment,
  deleteAssignment,
} from "../controllers/assignmentControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Office portal only; the field portal gets its own routes later
router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/crew", getCrewSummary);

router.get("/", listAssignments);
router.post("/", createAssignment);
router.get("/:id", getAssignment);
router.patch("/:id", updateAssignment);
router.delete("/:id", deleteAssignment);

router.patch("/:id/status", updateAssignmentStatus);
router.post("/:id/rating", rateAssignment);

export default router;
