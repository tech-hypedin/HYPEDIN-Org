import axios from "axios";
import { api, getErrorMessage } from "./api";

// "attachment; filename=\"PB-20261216-01-UPI.csv\"" -> "PB-20261216-01-UPI.csv"
const fileNameFrom = (header: unknown, fallback: string): string => {
  const match = typeof header === "string" ? /filename="?([^";]+)"?/i.exec(header) : null;
  return match?.[1] ?? fallback;
};

// Saves a Blob as a file in the browser's Downloads
export const saveBlob = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Downloads a file from the API (GET or POST). Returns the response headers.
// With responseType "blob", error messages arrive as a Blob too, so they're read back as JSON here.
export const downloadFile = async (
  method: "get" | "post",
  path: string,
  body: unknown,
  fallbackName: string
): Promise<Record<string, string>> => {
  try {
    const res = await api.request<Blob>({ method, url: path, data: body, responseType: "blob" });
    saveBlob(res.data, fileNameFrom(res.headers["content-disposition"], fallbackName));
    return res.headers as Record<string, string>;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
      let data: { message?: string; skipped?: string[] } | null = null;
      try {
        data = JSON.parse(await err.response.data.text()) as { message?: string; skipped?: string[] };
      } catch {
        data = null; // not JSON: fall back to the general message below
      }
      if (data?.message) {
        const skipped = data.skipped?.length
          ? ` Skipped: ${data.skipped.slice(0, 5).join("; ")}${data.skipped.length > 5 ? "…" : ""}`
          : "";
        throw new Error(`${data.message}${skipped}`);
      }
    }
    throw new Error(getErrorMessage(err));
  }
};
