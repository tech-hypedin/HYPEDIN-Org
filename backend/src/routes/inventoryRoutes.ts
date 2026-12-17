import { Router } from "express";
import {
  listItems,
  getItem,
  createItem,
  updateItem,
  setItemActive,
  recordMovement,
  listItemMovements,
  getEventKit,
} from "../controllers/inventoryControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/events/:eventId", getEventKit);

router.get("/", listItems);
router.post("/", createItem);
router.get("/:id", getItem);
router.patch("/:id", updateItem);
router.patch("/:id/status", authorize("Admin"), setItemActive);

router.get("/:id/movements", listItemMovements);
router.post("/:id/movements", recordMovement); // StockOut is checked as Admin-only inside

export default router;
