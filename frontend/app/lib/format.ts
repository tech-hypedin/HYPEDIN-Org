const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// 2400000 -> "₹24,00,000"
export const formatINR = (amount: number): string => inr.format(amount);

// ISO date -> "15 Dec 2026"
export const formatDate = (value?: string): string => (value ? dateFormat.format(new Date(value)) : "—");

export const formatDateTime = (value?: string): string => (value ? dateTimeFormat.format(new Date(value)) : "—");

// ISO date -> "2026-12-15" for <input type="date">
export const toDateInput = (value: string): string => value.slice(0, 10);

// "Aarav Mehta" -> "AM"
export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

// "Red Bull, Thums Up,  " -> ["Red Bull", "Thums Up"]
export const splitList = (text: string): string[] =>
  text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

// Reads the name from a populated reference, or "—" if it wasn't populated
export const refName = (value: unknown): string =>
  value && typeof value === "object" && "name" in value ? String((value as { name: string }).name) : "—";
