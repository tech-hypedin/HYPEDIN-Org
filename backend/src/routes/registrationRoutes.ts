import { Router } from "express";
import {
  getEventForm,
  createForm,
  updateForm,
  regenerateFormLink,
  listRegistrations,
  getRegistrationStats,
  exportRegistrations,
  addOfficeRegistration,
  deleteRegistration,
} from "../controllers/registrationControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

router.use(authenticate, authorize("Admin", "Manager"));

// The event's form
router.get("/forms", getEventForm);
router.post("/forms", createForm);
router.patch("/forms/:id", updateForm);
router.post("/forms/:id/new-link", regenerateFormLink);

// Registrations
router.get("/stats", getRegistrationStats);
router.get("/export", exportRegistrations);
router.get("/", listRegistrations);
router.post("/", addOfficeRegistration);
router.delete("/:id", authorize("Admin"), deleteRegistration);

export default router;
