import { Router } from "express";
import {
  listPocs,
  getPoc,
  createPoc,
  updatePoc,
  createPocLogin,
  updatePocPayoutDetails,
  reviewPocKyc,
  ratePoc,
  markPocContacted,
  setPocActive,
} from "../controllers/pocControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Every POC route needs a logged-in Admin or Manager
router.use(authenticate, authorize("Admin", "Manager"));

router.get("/", listPocs);
router.get("/:id", getPoc);
router.post("/", createPoc);
router.patch("/:id", updatePoc);

router.post("/:id/login", createPocLogin);
router.patch("/:id/payout-details", updatePocPayoutDetails);
router.post("/:id/rating", ratePoc);
router.patch("/:id/contacted", markPocContacted);

// Only Admins approve KYC or hide a POC
router.patch("/:id/kyc", authorize("Admin"), reviewPocKyc);
router.patch("/:id/status", authorize("Admin"), setPocActive);

export default router;
