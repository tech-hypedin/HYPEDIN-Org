import { Router } from "express";
import {
  listCampaigns,
  getCampaignStats,
  getCampaign,
  createCampaign,
  updateCampaign,
  updateCampaignStatus,
  deleteCampaign,
} from "../controllers/campaignControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Every campaign route needs a logged-in Admin or Manager
router.use(authenticate, authorize("Admin", "Manager"));

router.get("/", listCampaigns);
router.get("/stats", getCampaignStats); // must come before /:id
router.get("/:id", getCampaign);
router.patch("/:id/status", updateCampaignStatus);

router.post("/", authorize("Admin"), createCampaign);
router.patch("/:id", authorize("Admin"), updateCampaign);
router.delete("/:id", authorize("Admin"), deleteCampaign);

export default router;