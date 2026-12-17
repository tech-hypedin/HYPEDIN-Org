import helmet from "helmet";

const isProduction = process.env.NODE_ENV === "production";

export const helmetMiddleware = helmet({
    // Enable HSTS only in production
    strictTransportSecurity: isProduction ? { maxAge: 31536000, includeSubDomains: false, preload: false } : false,

    // Prevent clickjacking
    xFrameOptions: { action: "deny" },

    // Limit referrer information
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },

    // Allow resources from the same site
    crossOriginResourcePolicy: { policy: "same-site" },

    // Isolate browsing contexts
    crossOriginOpenerPolicy: { policy: "same-origin" },

    // API doesn't serve browser-rendered HTML
    contentSecurityPolicy: false
});