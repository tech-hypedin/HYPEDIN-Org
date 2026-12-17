import { Router } from "express";
import { getLiveOps } from "../controllers/liveOpsControllers.js";
import { authenticate, authorize } from "../middlewares/authMiddleware.js";

const router = Router();

// Office portal: Admins see everything, Managers only their campaigns
router.use(authenticate, authorize("Admin", "Manager"));

router.get("/", getLiveOps);

export default router;
