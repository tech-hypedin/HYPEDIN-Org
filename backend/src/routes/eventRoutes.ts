import { Router } from "express";
import {
  listEvents,
  getEventStats,
  getEvent,
  createEvent,
  updateEvent,
  updateEventStatus,
  updateEventNoc,
  updateEventMetrics,
  addChecklistItem,
  updateChecklistItem,
  removeChecklistItem,
  addInventoryItem,
  updateInventoryItem,
  removeInventoryItem,
  deleteEvent,
} from "../controllers/eventControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Office portal only for now; the field portal gets its own routes later
router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/stats", getEventStats);

router.get("/", listEvents);
router.post("/", createEvent);
router.get("/:id", getEvent);
router.patch("/:id", updateEvent);
router.delete("/:id", deleteEvent);

router.patch("/:id/status", updateEventStatus); // Verified is checked as Admin-only inside
router.patch("/:id/noc", updateEventNoc);
router.patch("/:id/metrics", updateEventMetrics);

router.post("/:id/checklist", addChecklistItem);
router.patch("/:id/checklist/:itemId", updateChecklistItem);
router.delete("/:id/checklist/:itemId", removeChecklistItem);

router.post("/:id/inventory", addInventoryItem);
router.patch("/:id/inventory/:itemId", updateInventoryItem);
router.delete("/:id/inventory/:itemId", removeInventoryItem);

export default router;
