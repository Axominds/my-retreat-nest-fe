import { API_BASE_URL, getPortalType } from "@/lib/constants";
import { tenantSlugFromHost } from "@/lib/tenant-host";
import type { ApiEnvelope } from "@/types/api";

export class ApiError extends Error {
  status: number;
  data: ApiEnvelope<null>;

  constructor(status: number, data: ApiEnvelope<null>) {
    super(data.message || "An unexpected error occurred");
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

/**
 * Access tokens live only in memory. A page load restores the session from the
 * httpOnly refresh cookie, so nothing durable is available to an XSS payload.
 */
const accessTokens = new Map<string, string>();

/** The backend returns 401 for an expired/invalid token and 403 for a portal
 *  mismatch; both are worth one silent refresh attempt. */
function shouldAttemptRefresh(status: number): boolean {
  return status === 401 || status === 403;
}

let forcedLoginType: string | null = null;

export function setForcedLoginType(type: string | null) {
  forcedLoginType = type;
}

export function setAccessToken(type: string, token: string | null) {
  if (typeof window === "undefined") return;
  if (token === null) {
    accessTokens.delete(type);
  } else {
    accessTokens.set(type, token);
  }
}

/**
 * Resolves the active portal deterministically. sessionStorage (written by
 * PortalTypeSetter in a parent effect) can still hold the *previous* page's
 * value when child data-fetching effects run — e.g. right after tenant-admin
 * login the stored portal is still "admin" while the token lives in the
 * "retreat" slot. The URL itself is always current, so tenant admin URLs win.
 */
function currentPortalType(): string | null {
  if (forcedLoginType) return forcedLoginType;
  if (typeof window !== "undefined") {
    const { pathname, hostname } = window.location;
    if (tenantSlugFromHost(hostname) != null && pathname.startsWith("/admin")) {
      return "retreat";
    }
  }
  return getPortalType();
}

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  const portalType = currentPortalType();
  if (portalType) {
    return accessTokens.get(portalType) ?? null;
  }
  return null;
}

export function getAccessTokenFor(type: string): string | null {
  if (typeof window === "undefined") return null;
  return accessTokens.get(type) ?? null;
}

export function clearTokens() {
  if (typeof window === "undefined") return;
  accessTokens.clear();
}

function getLoginType(): string | null {
  if (typeof window === "undefined") return null;
  return currentPortalType();
}

let refreshPromise: Promise<boolean> | null = null;

async function attemptRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const loginType = getLoginType();
      if (!loginType) return false;
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login_type: loginType }),
      });
      const json = await res.json();
      if (!res.ok || !json.data?.access_token) {
        clearTokens();
        return false;
      }
      setAccessToken(loginType, json.data.access_token);
      return true;
    } catch {
      clearTokens();
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

function redirectToLogin(loginType: string | null): never {
  clearTokens();
  // On tenant hosts the visible "/login" page doesn't exist — the tenant
  // admin login lives at the visible "/admin/login" (rewritten internally).
  const target =
    loginType === "admin"
      ? "/admin/login"
      : loginType === "retreat" &&
          typeof window !== "undefined" &&
          tenantSlugFromHost(window.location.hostname) != null
        ? "/admin/login"
        : "/login";
  if (typeof window !== "undefined") {
    window.location.href = target;
  }
  throw new ApiError(401, {
    data: null,
    message: "Session expired.",
    meta: null,
  });
}

async function parseResponse<T>(response: Response): Promise<ApiEnvelope<T>> {
  if (response.status === 204) {
    return { data: null as unknown as T, message: "", meta: null };
  }
  const text = await response.text();
  if (!text) {
    return { data: null as unknown as T, message: "", meta: null };
  }
  const json: ApiEnvelope<T> = JSON.parse(text);
  if (!response.ok) {
    throw new ApiError(response.status, json as unknown as ApiEnvelope<null>);
  }
  return json;
}

function buildHeaders(includeAuth: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = getAccessToken();
  if (includeAuth && token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

export async function get<T>(
  path: string,
  options?: { auth?: boolean; params?: Record<string, string | number> }
): Promise<ApiEnvelope<T>> {
  const url = new URL(`${API_BASE_URL}${path}`);
  if (options?.params) {
    Object.entries(options.params).forEach(([key, value]) => {
      url.searchParams.set(key, String(value));
    });
  }
  let headers = buildHeaders(options?.auth ?? false);
  const response = await fetch(url.toString(), { headers });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildHeaders(true);
      const retryResponse = await fetch(url.toString(), { headers });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function post<T>(
  path: string,
  body?: unknown,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  let headers = buildHeaders(options?.auth ?? false);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildHeaders(true);
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "POST",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function patch<T>(
  path: string,
  body?: unknown,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  let headers = buildHeaders(options?.auth ?? false);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "PATCH",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildHeaders(true);
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "PATCH",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function put<T>(
  path: string,
  body?: unknown,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  let headers = buildHeaders(options?.auth ?? false);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "PUT",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildHeaders(true);
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "PUT",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function del<T>(
  path: string,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  let headers = buildHeaders(options?.auth ?? false);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "DELETE",
    headers,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildHeaders(true);
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "DELETE",
        headers,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function patchForm<T>(
  path: string,
  formData: FormData,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  const buildFormHeaders = (): Record<string, string> => {
    const h: Record<string, string> = {};
    const token = getAccessToken();
    if (options?.auth && token) {
      h["Authorization"] = `Bearer ${token}`;
    }
    return h;
  };
  let headers = buildFormHeaders();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "PATCH",
    headers,
    body: formData,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildFormHeaders();
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "PATCH",
        headers,
        body: formData,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}

export async function postForm<T>(
  path: string,
  formData: FormData,
  options?: { auth?: boolean }
): Promise<ApiEnvelope<T>> {
  const buildFormHeaders = (): Record<string, string> => {
    const h: Record<string, string> = {};
    const token = getAccessToken();
    if (options?.auth && token) {
      h["Authorization"] = `Bearer ${token}`;
    }
    return h;
  };
  let headers = buildFormHeaders();
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers,
    body: formData,
  });
  if (shouldAttemptRefresh(response.status) && options?.auth) {
    const loginType = getLoginType();
    if (await attemptRefresh()) {
      headers = buildFormHeaders();
      const retryResponse = await fetch(`${API_BASE_URL}${path}`, {
        method: "POST",
        headers,
        body: formData,
      });
      return parseResponse<T>(retryResponse);
    }
    redirectToLogin(loginType);
  }
  return parseResponse<T>(response);
}
