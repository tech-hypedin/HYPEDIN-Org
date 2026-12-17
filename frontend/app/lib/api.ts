import axios from "axios";

// Every request goes to the backend with the login cookie
export const api = axios.create({
  baseURL: `${process.env.NEXT_PUBLIC_API_URL}/api/v1`,
  withCredentials: true,
});

export const AUTH_EXPIRED_EVENT = "auth:expired";

// If the session runs out mid-use, tell AuthContext so it sends the user to the login page
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url: string = error?.config?.url ?? "";
    if (error?.response?.status === 401 && !url.startsWith("/auth/") && typeof window !== "undefined") {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
    return Promise.reject(error);
  }
);

// Turns any error into a message for the screen
export const getErrorMessage = (error: unknown, fallback = "Something went wrong. Please try again."): string => {
  if (axios.isAxiosError<{ message?: string }>(error)) {
    if (!error.response) return "Can't reach the server. Is the backend running?";
    return error.response.data?.message ?? fallback;
  }
  return fallback;
};

// "/campaigns", { status: "Live", search: "" } -> "/campaigns?status=Live" (empty values are left out)
export const withQuery = (path: string, params: Record<string, string | number | boolean | undefined>): string => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
};
