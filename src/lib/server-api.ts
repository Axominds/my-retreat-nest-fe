import { API_BASE_URL } from "@/lib/constants";

/**
 * Base URL for server-side calls to the backend (BFF route handlers and the
 * tenant-validation middleware). Compose sets this to the backend service
 * name; the browser keeps using `API_BASE_URL`.
 */
export const SERVER_API_BASE_URL = (
  process.env.API_INTERNAL_BASE_URL ?? API_BASE_URL
).replace(/\/+$/, "");
