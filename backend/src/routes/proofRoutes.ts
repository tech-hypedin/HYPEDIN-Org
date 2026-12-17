import { Router } from "express";
import {
  listProofs,
  getEventProofSummary,
  getProofFile,
  uploadOfficeProof,
  reviewProof,
  deleteOfficeProof,
} from "../controllers/proofControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";
import { uploadSingleFile } from "../middlewares/uploadMiddleware.js";

const router = Router();

router.use(authenticate);

// The file itself: office staff and field users (access is checked inside)
router.get("/:id/file", getProofFile);

// Everything else is office only
router.use(authorize("Admin", "Manager"));

router.get("/summary", getEventProofSummary);
router.get("/", listProofs);
router.post("/", uploadSingleFile, uploadOfficeProof);
router.patch("/:id/review", reviewProof);
router.delete("/:id", deleteOfficeProof);

export default router;
