import { Router } from "express";
import { getPublicForm, submitPublicRegistration } from "../controllers/registrationControllers.js";

// No login: the student sign-up page (/r/<slug> on the frontend)
const router = Router();

router.get("/forms/:slug", getPublicForm);
router.post("/forms/:slug/register", submitPublicRegistration);

export default router;
