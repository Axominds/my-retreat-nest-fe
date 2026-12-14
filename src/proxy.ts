import { NextResponse, type NextRequest } from "next/server";
import { API_BASE_URL } from "@/lib/constants";
import { SERVER_API_BASE_URL } from "@/lib/server-api";
import { apexEqualsHost, apexUrl, isApexHost, tenantSlugFromHost } from "@/lib/tenant-host";

const ROOT_DOMAIN = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localhost").toLowerCase();
const VALIDATE_TIMEOUT_MS = 5000;
const IS_DEV = process.env.NODE_ENV !== "production";

/** Backend origin allowed for browser fetches and `<img>` sources. */
const API_ORIGIN = (() => {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    return "";
  }
})();

/** Leaflet map tiles. Marker images are self-hosted from `public/leaflet/`. */
const MAP_TILE_ORIGIN = "https://*.tile.openstreetmap.org";
/** Nominatim geocoding used by the map search box. */
const GEOCODING_ORIGIN = "https://nominatim.openstreetmap.org";

function backendUnavailablePage(slug: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Temporarily unavailable</title></head><body style="font-family: Georgia, serif; background: #faf7f1; color: #1c1917; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0;"><main style="text-align: center; padding: 2rem;"><h1 style="font-size: 2rem; font-weight: 500;">${slug} is waking up</h1><p style="color: #78716c;">Our servers are starting. Please reload in a few seconds.</p></main></body></html>`;
}

function contentSecurityPolicy(nonce: string): string {
  const directives = [
    "default-src 'self'",
    // Next.js applies the request nonce to its runtime and page bundles.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${IS_DEV ? " 'unsafe-eval'" : ""}`,
    // React style props and sanitized rich text use style attributes; nonces
    // do not cover attributes, so inline styles must stay allowed.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: https://images.unsplash.com ${MAP_TILE_ORIGIN}${API_ORIGIN ? ` ${API_ORIGIN}` : ""}`,
    "font-src 'self' data:",
    `connect-src 'self' ${GEOCODING_ORIGIN}${API_ORIGIN ? ` ${API_ORIGIN}` : ""}${IS_DEV ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!IS_DEV) {
    directives.push("upgrade-insecure-requests");
  }
  return directives.join("; ");
}

function applySecurityHeaders(response: NextResponse, csp: string): NextResponse {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );
  response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return response;
}

/**
 * Tenant identity is derived from the validated host, never from request
 * headers. Strip anything a client sent so downstream code cannot be tricked
 * into trusting it.
 */
function requestHeadersFor(request: NextRequest, nonce: string, csp: string): Headers {
  const headers = new Headers(request.headers);
  headers.delete("x-tenant-slug");
  headers.delete("x-tenant-id");
  // Overwrite (never trust) nonce/CSP headers supplied by the client.
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  return headers;
}

/**
 * Multi-tenant routing:
 * - `xyz.<root>` → validate via backend (headers-only) → rewrite to
 *   `/sites/[slug]/...`.
 * - Unknown/unpublished slug → redirect to apex (never to the same host —
 *   that would loop; falls back to a dead-end 404 rewrite instead).
 * - Backend unreachable → 503 page, no redirect (a redirect would hide the
 *   outage and historically looped on relative Locations).
 * - Apex / reserved / foreign hosts → pass through untouched.
 * - Direct `/sites/<slug>` requests pass through after tenant headers are
 *   stripped; the page validates the slug against the backend.
 */
async function route(request: NextRequest, requestHeaders: Headers): Promise<NextResponse> {
  const incomingHost = request.headers.get("host") ?? "";
  const pathname = request.nextUrl.pathname;

  // Apex direct access to a tenant admin path is unsupported — bounce to
  // the tenant subdomain admin instead. Direct `/sites/<slug>` public access
  // is kept for previews.
  const adminMatch = pathname.match(/^\/sites\/([^/]+)\/admin(\/.*)?$/);
  if (adminMatch && isApexHost(incomingHost, ROOT_DOMAIN)) {
    const [, adminSlug, adminRest] = adminMatch;
    const apexHost = incomingHost.split(":")[0].toLowerCase().replace(/\.+$/, "");
    const hostPort = incomingHost.includes(":") ? `:${incomingHost.split(":").slice(1).join(":")}` : "";
    const protocol =
      apexHost === "localhost" || apexHost === "127.0.0.1" ? "http" : "https";
    return NextResponse.redirect(
      `${protocol}://${adminSlug}.${apexHost}${hostPort}/admin${adminRest ?? ""}`
    );
  }

  if (pathname.startsWith("/sites/")) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const slug = tenantSlugFromHost(incomingHost, ROOT_DOMAIN);
  if (!slug) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const validateHeaders = new Headers();
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  if (origin) validateHeaders.set("origin", origin);
  if (referer) validateHeaders.set("referer", referer);
  // Server fetches send no Origin — forward the inbound host explicitly.
  validateHeaders.set("x-forwarded-host", incomingHost);

  let reachable = true;
  let tenant: { retreat_id: number; slug: string; name: string } | null = null;
  try {
    const response = await fetch(`${SERVER_API_BASE_URL}/retreats/validate/`, {
      headers: validateHeaders,
      cache: "no-store",
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
    if (response.ok) {
      const json = await response.json();
      tenant = json.data;
    }
  } catch {
    reachable = false;
  }

  if (!tenant) {
    if (!reachable) {
      return new NextResponse(backendUnavailablePage(slug), {
        status: 503,
        headers: { "content-type": "text/html; charset=utf-8", "retry-after": "5" },
      });
    }
    const apex = apexUrl("/");
    if (apexEqualsHost(apex, incomingHost)) {
      // Redirecting would land back on this host and loop — dead-end instead.
      const url = request.nextUrl.clone();
      url.pathname = `/sites/${slug}/not-found`;
      return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    }
    return NextResponse.redirect(apex);
  }

  const url = request.nextUrl.clone();
  url.pathname = `/sites/${tenant.slug}${pathname}`;

  return NextResponse.rewrite(url, { request: { headers: requestHeaders } });
}

export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = contentSecurityPolicy(nonce);
  const response = await route(request, requestHeadersFor(request, nonce, csp));
  return applySecurityHeaders(response, csp);
}

export const config = {
  matcher: ["/((?!_next|api|favicon.ico|.*\\..*).*)"],
};
