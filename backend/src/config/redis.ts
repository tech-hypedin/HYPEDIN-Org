import { Redis } from "ioredis";

// 1. ENVIRONMENT VALIDATION
const redisUrl = process.env.REDIS_URL;
const nodeEnv = process.env.NODE_ENV ?? "development";
const isProduction = nodeEnv === "production";

if (!redisUrl?.trim()) {
    throw new Error("[Redis] REDIS_URL is required");
}

let parsedRedisUrl: URL;

try {
    parsedRedisUrl = new URL(redisUrl);
} catch {
    throw new Error("[Redis] Invalid REDIS_URL");
}

if (parsedRedisUrl.protocol !== "redis:" && parsedRedisUrl.protocol !== "rediss:") {
    throw new Error("[Redis] Unsupported Redis protocol");
}

if (!parsedRedisUrl.hostname) {
    throw new Error("[Redis] Redis hostname is required");
}

if (parsedRedisUrl.port && (!/^\d+$/.test(parsedRedisUrl.port) || Number(parsedRedisUrl.port) < 1 || Number(parsedRedisUrl.port) > 65535)) {
    throw new Error("[Redis] Invalid Redis port");
}

// Production requires dedicated ACL credentials.
// TLS is supported but not mandatory for a private Docker network.
if (isProduction) {
    if (!parsedRedisUrl.username || !parsedRedisUrl.password) {
        throw new Error(
            "[Redis] Dedicated ACL credentials are required in production"
        );
    }
}

// 2. REDIS CLIENT
export const redisClient = new Redis(redisUrl, {
    lazyConnect: true,

    connectTimeout: 10_000,
    commandTimeout: 5_000,
    keepAlive: 10_000,

    connectionName: "hypedin-org-backend",

    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    enableReadyCheck: true,

    retryStrategy(times: number) {
        const delay = Math.min(
            250 * 2 ** Math.min(times - 1, 7),
            30_000
        );

        return delay + Math.floor(Math.random() * 250);
    }
});

// 3. EVENT LISTENERS
redisClient.on("connect", () => {
    console.info("[Redis] Connection established");
});

redisClient.on("ready", () => {
    console.info("[Redis] Client ready");
});

redisClient.on("reconnecting", (delay: number) => {
    console.warn(`[Redis] Reconnecting in ${delay}ms`);
});

redisClient.on("error", (error: Error) => {
    const errorCode = "code" in error
        ? String(error.code)
        : "UNKNOWN";

    console.error("[Redis] Connection error", {
        name: error.name,
        code: errorCode
    });
});

// 4. TIMEOUT UTILITY
function withTimeout<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    });

    return Promise.race([operation, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

// 5. STARTUP MANAGEMENT
let startupPromise: Promise<void> | undefined;
let shutdownPromise: Promise<void> | undefined;
let isShuttingDown = false;

async function initializeRedis(): Promise<void> {
    try {
        await withTimeout(redisClient.connect(), 15_000, "[Redis] Initial connection timed out");

        const response = await withTimeout(redisClient.ping(), 5_000, "[Redis] Health check timed out");

        if (response !== "PONG") {
            throw new Error("[Redis] Health check failed");
        }

        console.info("[Redis] Successfully connected");
    } catch (error) {
        redisClient.disconnect();

        console.error("[Redis] Initialization failed", { name: error instanceof Error ? error.name : "UnknownError" });

        throw new Error("[Redis] Initialization failed", { cause: error });
    }
}

export function connectRedis(): Promise<void> {
    if (isShuttingDown) {
        return Promise.reject(new Error("[Redis] Application is shutting down"));
    }

    startupPromise ??= initializeRedis();

    return startupPromise;
}

// 6. SHUTDOWN MANAGEMENT
async function shutdownRedis(): Promise<void> {
    if (redisClient.status === "end") {
        return;
    }

    if (redisClient.status !== "ready") {
        redisClient.disconnect();
        return;
    }

    try {
        await withTimeout(redisClient.quit(), 7_000, "[Redis] Graceful shutdown timed out");

        console.info("[Redis] Disconnected gracefully");
    } catch {
        console.warn("[Redis] Forcing connection shutdown");
        redisClient.disconnect();
    }
}

export function disconnectRedis(): Promise<void> {
    isShuttingDown = true;

    shutdownPromise ??= shutdownRedis();

    return shutdownPromise;
}