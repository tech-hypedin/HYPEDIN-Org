import { Redis } from "ioredis";

// 1. Environment validation
const redisUrl = process.env.REDIS_URL;
const nodeEnv = process.env.NODE_ENV ?? "development";

if (!redisUrl) {
    throw new Error("[Redis] REDIS_URL is required");
}

let parsedRedisUrl: URL;

try {
    parsedRedisUrl = new URL(redisUrl);
} catch {
    throw new Error("[Redis] Invalid REDIS_URL");
}

if (parsedRedisUrl.protocol !== "redis:" && parsedRedisUrl.protocol !== "rediss:") {
    throw new Error("[Redis] Only redis:// and rediss:// protocols are supported");
}

if (!parsedRedisUrl.hostname) {
    throw new Error("[Redis] Redis hostname is required");
}

if (parsedRedisUrl.port && (!/^\d+$/.test(parsedRedisUrl.port) || Number(parsedRedisUrl.port) < 1 ||Number(parsedRedisUrl.port) > 65535)) {
    throw new Error("[Redis] Invalid Redis port");
}

// Production security requirements.
if (nodeEnv === "production") {
    if (parsedRedisUrl.protocol !== "rediss:") {
        throw new Error("[Redis] TLS is mandatory in production");
    }

    if (!parsedRedisUrl.username || !parsedRedisUrl.password) {
        throw new Error("[Redis] Dedicated ACL credentials are required in production");
    }
}

// 2. Redis client
export const redisClient = new Redis(redisUrl, {
    // Connection management
    lazyConnect: true,
    connectTimeout: 10_000,
    keepAlive: 10_000,
    connectionName: "bgmi-application-service",

    // Command management
    commandTimeout: 5_000,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    enableReadyCheck: true,

    // Don't automatically replay unfinished commands.
    autoResendUnfulfilledCommands: false,

    // Automatic reconnection with exponential backoff.
    retryStrategy(times: number) {
        const delay = Math.min(250 * 2 ** Math.min(times - 1, 7), 30_000);
        const jitter = Math.floor(Math.random() * 250);
        return delay + jitter;
    }
});

// 3. Redis event listeners
redisClient.on("connect", () => {
    console.info("[Redis] Connection established");
});

redisClient.on("ready", () => {
    console.info("[Redis] Client ready");
});

redisClient.on("reconnecting", (delay: number) => {
    console.warn(`[Redis] Reconnecting in ${delay}ms`);
});

redisClient.on("close", () => {
    console.warn("[Redis] Connection closed");
});

redisClient.on("end", () => {
    console.warn("[Redis] Connection ended");
});

redisClient.on("error", (error: Error) => {
    const errorCode = "code" in error ? String(error.code) : "UNKNOWN";
    console.error("[Redis] Connection error", { name: error.name, code: errorCode });
});

// 4. Timeout utility
function withTimeout<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new Error(message));
        }, timeoutMs);
    });

    return Promise.race([operation, timeout]).finally(() => {
        if (timer) {
            clearTimeout(timer);
        }
    });
}

// 5. Redis startup
let startupPromise: Promise<void> | undefined;
let shutdownPromise: Promise<void> | undefined;
let isShuttingDown = false;


function waitForRedisReady(): Promise<void> {
    if (redisClient.status === "ready") {
        return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
        let settled = false;

        const cleanup = () => {
            clearTimeout(timer);
            redisClient.removeListener("ready", onReady);
            redisClient.removeListener("end", onEnd);
        };

        const finish = (error?: Error) => {
            if (settled) return;

            settled = true;
            cleanup();

            if (error) {
                reject(error);
            } else {
                resolve();
            }
        };

        const onReady = () => finish();

        const onEnd = () => {
            finish(new Error("[Redis] Connection ended before becoming ready"));
        };

        const timer = setTimeout(() => {
            finish(new Error("[Redis] Connection readiness timed out"));
        }, 15_000);

        redisClient.once("ready", onReady);
        redisClient.once("end", onEnd);

        // Handle the possibility that Redis became ready
        // while the event listeners were being registered.
        if (redisClient.status === "ready") {
            finish();
        }
    });
}

async function initializeRedis(): Promise<void> {
    try {
        // Start connection only if the client has not started connecting.
        if (redisClient.status === "wait") {
            await withTimeout(redisClient.connect(), 15_000, "Redis initial connection timed out");
        } else if (redisClient.status === "connecting") {
            // Connection is already in progress.
            // Wait for the ready event instead of calling connect() again.
            await withTimeout(waitForRedisReady(), 15_000, "Redis initial connection timed out");
        } else if (redisClient.status !== "ready") {
            throw new Error(`[Redis] Cannot initialize client in state: ${redisClient.status}`);
        }

        // Verify that Redis can process commands.
        const response = await withTimeout(redisClient.ping(), 5_000, "Redis health check timed out");

        if (response !== "PONG") {
            throw new Error("[Redis] Health check failed");
        }

        console.info("[Redis] Successfully connected");
    } catch (error) {
        // Permanently close this client after startup failure.
        redisClient.disconnect();

        console.error("[Redis] Initial connection failed", { name: error instanceof Error ? error.name : "UnknownError" });

        throw new Error("[Redis] Initialization failed", { cause: error });
    }
}

export function connectRedis(): Promise<void> {
    if (isShuttingDown) {
        return Promise.reject(new Error("[Redis] Application is shutting down"));
    }

    // Reuse the same startup promise for concurrent calls.
    if (!startupPromise) {
        startupPromise = initializeRedis();
    }

    return startupPromise;
}

// 6. Redis shutdown
async function shutdownRedis(): Promise<void> {
    if (redisClient.status === "end") {
        return;
    }

    // Don't wait for a connection during shutdown.
    if (redisClient.status !== "ready") {
        redisClient.disconnect();
        return;
    }

    try {
        await withTimeout(redisClient.quit(), 7_000, "Redis graceful shutdown timed out");
        console.info("[Redis] Disconnected gracefully");
    } catch {
        console.warn("[Redis] Forcing connection shutdown");
        redisClient.disconnect();
    }
}

export function disconnectRedis(): Promise<void> {
    isShuttingDown = true;

    if (!shutdownPromise) {
        shutdownPromise = shutdownRedis();
    }

    return shutdownPromise;
}