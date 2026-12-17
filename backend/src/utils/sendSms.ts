export const sendSms = async (to: string, message: string): Promise<void> => {
  if (process.env.NODE_ENV !== "production") {
    console.log(`[SMS to ${to}] ${message}`);
    return;
  }

  // TODO: replace with your SMS provider (e.g. Plivo) before going live
  throw new Error("SMS provider not configured");
};