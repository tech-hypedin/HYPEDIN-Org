import { Router } from "express";
import {
  listVolunteers,
  listAvailableVolunteers,
  getVolunteer,
  createVolunteer,
  updateVolunteer,
  createVolunteerLogin,
  updateVolunteerPayoutDetails,
  reviewVolunteerKyc,
  rateVolunteer,
  setVolunteerActive,
} from "../controllers/volunteerControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Every volunteer route needs a logged-in Admin or Manager
router.use(authenticate, authorize("Admin", "Manager"));

// Fixed paths must come before /:id
router.get("/available", listAvailableVolunteers);

router.get("/", listVolunteers);
router.get("/:id", getVolunteer);
router.post("/", createVolunteer);
router.patch("/:id", updateVolunteer);

router.post("/:id/login", createVolunteerLogin);
router.patch("/:id/payout-details", updateVolunteerPayoutDetails);
router.post("/:id/rating", rateVolunteer);

router.patch("/:id/kyc", authorize("Admin"), reviewVolunteerKyc);
router.patch("/:id/status", authorize("Admin"), setVolunteerActive);

export default router;