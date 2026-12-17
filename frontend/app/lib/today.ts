import { useSyncExternalStore } from "react";

// Today's date in India ("2026-12-17"), read on the client only: the server-built page has no "today",
// so this is "" during that first render and fills in straight after.
const todayInIndia = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const noSubscribe = () => () => undefined;

export const useTodayIST = (): string => useSyncExternalStore(noSubscribe, todayInIndia, () => "");

// "Today", "Tomorrow", "Yesterday" or "Sat, 20 Dec" for an event date (stored as midnight UTC)
export const dayLabel = (eventDate: string, today: string): string => {
  const day = eventDate.slice(0, 10);
  if (today) {
    const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Tomorrow";
    if (diff === -1) return "Yesterday";
  }
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
};
