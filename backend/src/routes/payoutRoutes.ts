import { Router } from "express";
import {
  listPayouts,
  getPayoutStats,
  getPayout,
  generateEventPayouts,
  updatePayout,
  updatePayoutStatus,
  bulkUpdatePayoutStatus,
  exportPayouts,
  listBatches,
  getBatch,
  downloadBatchCsv,
  recordPayoutPayment,
  recordBatchPayments,
} from "../controllers/payoutControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/stats", getPayoutStats);
router.post("/generate", generateEventPayouts);
router.post("/bulk-status", bulkUpdatePayoutStatus); // approving inside is checked as Admin-only

// Money out: Admin only (the CSV contains full bank / UPI details)
router.post("/export", authorize("Admin"), exportPayouts);
router.get("/batches", authorize("Admin"), listBatches);
router.get("/batches/:id", authorize("Admin"), getBatch);
router.get("/batches/:id/csv", authorize("Admin"), downloadBatchCsv);
router.post("/batches/:id/payments", authorize("Admin"), recordBatchPayments);

router.get("/", listPayouts);
router.get("/:id", getPayout);
router.patch("/:id", updatePayout);
router.patch("/:id/status", updatePayoutStatus); // approving inside is checked as Admin-only
router.post("/:id/payment", authorize("Admin"), recordPayoutPayment);

export default router;
