import mongoose from "mongoose";

// 1. Environment validation
const nodeEnv = process.env.NODE_ENV ?? "development";

function getMongoUri(): string {
    const uri = process.env.MONGODB_URI;

    if (!uri || !uri.trim()) {
        throw new Error("[MongoDB] MONGODB_URI is required");
    }

    if (uri !== uri.trim()) {
        throw new Error("[MongoDB] MONGODB_URI contains surrounding whitespace");
    }

    let parsedUri: URL;

    try {
        parsedUri = new URL(uri);
    } catch {
        throw new Error("[MongoDB] Invalid MongoDB connection URI");
    }

    if (parsedUri.protocol !== "mongodb:" && parsedUri.protocol !== "mongodb+srv:") {
        throw new Error("[MongoDB] Unsupported MongoDB protocol");
    }

    if (!parsedUri.hostname) {
        throw new Error("[MongoDB] MongoDB hostname is required");
    }

    // Require authentication credentials in production.
    if (nodeEnv === "production") {
        if (!parsedUri.username || !parsedUri.password) {
            throw new Error("[MongoDB] Authentication credentials are required in production");
        }
    }

    return uri;
}

const mongoUri = getMongoUri();

// 2. Mongoose configuration
mongoose.set("bufferCommands", false);

const mongoOptions: mongoose.ConnectOptions = {
    // Connection timeouts
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
    socketTimeoutMS: 45_000,

    // Connection pool
    maxPoolSize: 30,
    minPoolSize: 0,
    maxIdleTimeMS: 60_000,
    waitQueueTimeoutMS: 5_000,

    // Index management
    autoIndex: nodeEnv !== "production"
};

// 3. Connection event listeners
mongoose.connection.on("connected", () => {
    console.info("[MongoDB] Connected successfully");
});

mongoose.connection.on("disconnected", () => {
    console.warn("[MongoDB] Connection lost");
});

mongoose.connection.on("reconnected", () => {
    console.info("[MongoDB] Reconnected successfully");
});

mongoose.connection.on("error", (error: Error) => {
    console.error("[MongoDB] Connection error", { name: error.name });
});

// 4. Connection lifecycle
let connectionPromise: Promise<typeof mongoose> | undefined;
let shutdownPromise: Promise<void> | undefined;
let isShuttingDown = false;

export function connectDatabase(): Promise<typeof mongoose> {
    if (isShuttingDown) {
        return Promise.reject(new Error("[MongoDB] Application is shutting down"));
    }

    // Already connected.
    if (mongoose.connection.readyState === 1) {
        return Promise.resolve(mongoose);
    }

    // Reuse an ongoing connection attempt.
    if (connectionPromise) {
        return connectionPromise;
    }

    // Avoid unexpected concurrent connection/disconnection.
    if (mongoose.connection.readyState !== 0) {
        return Promise.reject(new Error(`[MongoDB] Cannot connect. Current state: ${mongoose.connection.readyState}`));
    }

    let attempt: Promise<typeof mongoose>;

    attempt = mongoose.connect(mongoUri, mongoOptions).catch(async (error: Error) => {
        // Clean up a failed initial connection.
        try {
            if (mongoose.connection.readyState !== 0) {
                await mongoose.disconnect();
            }
        } catch (cleanupError) {
            console.error("[MongoDB] Failed connection cleanup", { name: cleanupError instanceof Error ? cleanupError.name : "UnknownError" });
        }

        throw new Error("[MongoDB] Initial connection failed", { cause: error });
    }).finally(() => {
        // Allow a fresh attempt after completion or failure.
        if (connectionPromise === attempt) {
            connectionPromise = undefined;
        }
    });

    connectionPromise = attempt;

    return attempt;
}

// 5. Graceful disconnection
export function disconnectDatabase(): Promise<void> {
    isShuttingDown = true;

    if (!shutdownPromise) {
        shutdownPromise = (async () => {
            // Wait for any ongoing connection attempt.
            if (connectionPromise) {
                try {
                    await connectionPromise;
                } catch (error) {
                    // The initial connection failed.
                    // The connection attempt has already performed its cleanup.
                    console.warn("[MongoDB] Connection attempt failed before shutdown", { name: error instanceof Error ? error.name : "UnknownError" });
                }
            }

            // Disconnect if not already disconnected.
            if (mongoose.connection.readyState !== 0) {
                await mongoose.disconnect();
            }
            console.info("[MongoDB] Disconnected gracefully");
        })();
    }

    return shutdownPromise;
}