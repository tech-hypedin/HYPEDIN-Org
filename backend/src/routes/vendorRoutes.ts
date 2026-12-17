import { Router } from "express";
import {
  listVendors,
  listAvailableVendors,
  getVendor,
  createVendor,
  updateVendor,
  createVendorLogin,
  updateVendorPayoutDetails,
  reviewVendorKyc,
  rateVendor,
  setVendorActive,
} from "../controllers/vendorControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Every vendor route needs a logged-in Admin or Manager
router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/available", listAvailableVendors);

router.get("/", listVendors);
router.get("/:id", getVendor);
router.post("/", createVendor);
router.patch("/:id", updateVendor);

router.post("/:id/login", createVendorLogin);
router.patch("/:id/payout-details", updateVendorPayoutDetails);
router.post("/:id/rating", rateVendor);

router.patch("/:id/kyc", authorize("Admin"), reviewVendorKyc);
router.patch("/:id/status", authorize("Admin"), setVendorActive);

export default router;