import { Router } from "express";
import { redisClient } from "../config/redis.js";
import mongoose from "mongoose";

const healthRouter = Router();

// Liveness check
healthRouter.get("/live", (_req, res) => {
    return res.status(200).json({ success: true, status: "alive", timestamp: new Date().toISOString() });
});

// Readiness check
healthRouter.get("/ready", (_req, res) => {
    const mongoReady = mongoose.connection.readyState === 1;
    const redisReady = redisClient.status === "ready";

    const isReady = mongoReady && redisReady;

    return res.status(isReady ? 200 : 503).json({ success: isReady, status: isReady ? "ready" : "not_ready", services: { mongodb: mongoReady ? "connected" : "disconnected", redis: redisReady ? "connected" : "disconnected" }, timestamp: new Date().toISOString() });
});

export default healthRouter;
