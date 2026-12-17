import { Router } from "express";
import {
  getFieldProfile,
  listFieldEvents,
  getFieldEvent,
  respondToInvite,
  fieldCheckIn,
  fieldCheckOut,
  listFieldProofs,
  uploadFieldProof,
  deleteFieldProof,
  updateFieldMetrics,
  updateFieldChecklist,
} from "../controllers/fieldControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";
import { uploadSingleFile } from "../middlewares/uploadMiddleware.js";

const router = Router();

// Field portal: POCs, volunteers and vendors only
router.use(authenticate, authorize("POC", "Volunteer", "Vendor"));

router.get("/me", getFieldProfile);

router.get("/events", listFieldEvents);
router.get("/events/:id", getFieldEvent);
router.get("/events/:id/proofs", listFieldProofs);
router.post("/events/:id/proofs", uploadSingleFile, uploadFieldProof);
router.patch("/events/:id/metrics", updateFieldMetrics);
router.patch("/events/:id/checklist/:itemId", updateFieldChecklist);

router.patch("/assignments/:id/respond", respondToInvite);
router.post("/assignments/:id/check-in", fieldCheckIn);
router.post("/assignments/:id/check-out", fieldCheckOut);

router.delete("/proofs/:id", deleteFieldProof);

export default router;
