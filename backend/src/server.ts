import "dotenv/config";

import express from "express";
import cors, { type CorsOptions } from "cors";
import { rateLimit } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import cookieParser from "cookie-parser";

import { helmetMiddleware } from "./middlewares/helmet.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { connectRedis, disconnectRedis, redisClient } from "./config/redis.js";
// import { connectToRabbitMQ } from "./config/rabbitmq.js";
// import { startApplicationWorker1 } from "./workers/applicationWorker1.js";
// import { startApplicationWorker2 } from "./workers/applicationWorker2.js";
import authRouter from "./routes/authRoutes.js";
import campaignRouter from "./routes/campaignRoutes.js";
import campusRouter from "./routes/campusRoutes.js";
import pocRouter from "./routes/pocRoutes.js";
import volunteerRouter from "./routes/volunteerRoutes.js";
import vendorRouter from "./routes/vendorRoutes.js";
import userRouter from "./routes/userRoutes.js";
import eventRoutes from "./routes/eventRoutes.js";
import assignmentRoutes from "./routes/assignmentRoutes.js";
import proofRoutes from "./routes/proofRoutes.js";
import fieldRoutes from "./routes/fieldRoutes.js";
import payoutRoutes from "./routes/payoutRoutes.js";
import inventoryRoutes from "./routes/inventoryRoutes.js";
import registrationRoutes from "./routes/registrationRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";
import liveOpsRoutes from "./routes/liveOpsRoutes.js";

import healthRouter from "./routes/healthRoutes.js";

// Express Application
const app = express();

// Security headers
app.use(helmetMiddleware);

// CORS Configuration
const allowedOrigins = (process.env.CORS_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean);

const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
        // Allow requests without an Origin header
        if (!origin) {
            return callback(null, true);
        }
        // Check trusted origins
        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        // Deny browser CORS permission
        return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "X-Idempotency-Key"],
    exposedHeaders: ["X-Request-ID"],
    credentials: process.env.CORS_CREDENTIALS === "true",
    maxAge: 86400,
    optionsSuccessStatus: 204
};

app.use(cors(corsOptions));

// Health Check Routes
app.use("/health", healthRouter);

// Cookie Parser
app.use(cookieParser());

// Server Configuration
const PORT = Number(process.env.PORT ?? 3002);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("[Application Service] Invalid PORT configuration");
}

let server: ReturnType<typeof app.listen> | undefined;

let isShuttingDown = false;

// Application Startup
async function startServer(): Promise<void> {
    try {
        // 1. Connect Redis
        await connectRedis();

        if (isShuttingDown) return;

        // 2. Connect MongoDB
        await connectDatabase();

        if (isShuttingDown) return;

        // 3. Connect RabbitMQ and initialize queue topology
        const rabbitMQURI: string | undefined = process.env.RABBITMQ_URL as string | undefined;

        if (!rabbitMQURI) {
            await shutdown("RABBITMQ_URL_FAILURE", 1);
            return;
        }
        
        // await connectToRabbitMQ(rabbitMQURI);

        if (isShuttingDown) return;

        // 4. Start Submit Application Worker
        // await Promise.all([
        //     startApplicationWorker1(),
        //     startApplicationWorker2()
        // ]);

        if (isShuttingDown) return;

        // 5. Redis-backed global rate limiter
        const globalRateLimiter = rateLimit({
            windowMs: 15 * 60 * 1000,
            limit: 1000,
            standardHeaders: "draft-8",
            legacyHeaders: false,
            message: {
                success: false,
                message: "Too many requests. Please try again later."
            },
            statusCode: 429,
            store: new RedisStore({
                sendCommand: (command: string, ...args: string[]) => redisClient.call(command, ...args) as Promise<RedisReply>,
                prefix: "hypedin-payments:rate-limit:"
            })
        });

        // 6. Register global rate limiter
        app.use(globalRateLimiter);

        // 7. Request body parsing
        // Parse request bodies only after rate limiting.
        app.use(express.json({ limit: "10mb" }));
        app.use(express.urlencoded({ extended: true, limit: "10mb" }));

        // Register Routers
        app.use("/api/v1/auth", authRouter);
        app.use("/api/v1/campaigns", campaignRouter);
        app.use("/api/v1/campuses", campusRouter);
        app.use("/api/v1/volunteers", volunteerRouter);
        app.use("/api/v1/vendors", vendorRouter);
        app.use("/api/v1/users", userRouter);
        app.use("/api/v1/pocs", pocRouter);
        app.use("/api/v1/events", eventRoutes);
        app.use("/api/v1/assignments", assignmentRoutes);
        app.use("/api/v1/proofs", proofRoutes);
        app.use("/api/v1/field", fieldRoutes);
        app.use("/api/v1/payouts", payoutRoutes);
        app.use("/api/v1/inventory", inventoryRoutes);
        app.use("/api/v1/registrations", registrationRoutes);
        app.use("/api/v1/public", publicRoutes);
        app.use("/api/v1/live-ops", liveOpsRoutes);

        if (isShuttingDown) return;

        // 8. Start HTTP server
        server = app.listen(PORT, () => {
            console.info(`[Application Service] Running on port ${PORT}`);
        });

        server.on("error", (error: Error) => {
            console.error("[Application Service] HTTP server error:", error);

            void shutdown("HTTP_SERVER_FAILURE", 1);
        });

    } catch (error: unknown) {
        console.error("[Application Service] Startup failed:", error);

        await shutdown("STARTUP_FAILURE", 1);
    }
}

// Graceful Shutdown
async function shutdown(signal: string, exitCode = 0): Promise<void> {
    if (isShuttingDown) return;

    isShuttingDown = true;

    console.info(`[Application Service] ${signal} received. Shutting down...`);

    let shutdownFailed = false;

    // 1. Stop accepting new HTTP requests
    try {
        if (server?.listening) {
            await new Promise<void>((resolve, reject) => {
                server!.close((error) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve();
                    }
                });

                server!.closeIdleConnections();
            });
        }
    } catch (error: unknown) {
        shutdownFailed = true;

        console.error("[Application Service] HTTP shutdown failed:", error);
    }

    // 2. Cleanup dependencies in the correct order
    const cleanupTasks = [
        { name: "Redis", cleanup: disconnectRedis },
        { name: "MongoDB", cleanup: disconnectDatabase }
    ];

    // Attempt every cleanup even if one fails
    for (const task of cleanupTasks) {
        try {
            await task.cleanup();

            console.info(`[Application Service] ${task.name} disconnected successfully`);
        } catch (error: unknown) {
            shutdownFailed = true;

            console.error(`[Application Service] ${task.name} shutdown failed:`, error);
        }
    }

    if (shutdownFailed) {
        console.error("[Application Service] Shutdown completed with errors");
    } else {
        console.info("[Application Service] Shutdown completed successfully");
    }
    process.exitCode = shutdownFailed ? 1 : exitCode;
}

// Process Signal Handlers
process.once("SIGINT", () => {
    void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
});

// Start Application
void startServer();