import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  REFRESH_TOKEN_COOKIE_NAME,
  ADMIN_REFRESH_TOKEN_COOKIE_NAME,
  RETREAT_REFRESH_TOKEN_COOKIE_NAME,
  refreshCookieName,
} from "@/lib/constants";
import { SERVER_API_BASE_URL } from "@/lib/server-api";

const ALL_REFRESH_COOKIES = [
  REFRESH_TOKEN_COOKIE_NAME,
  ADMIN_REFRESH_TOKEN_COOKIE_NAME,
  RETREAT_REFRESH_TOKEN_COOKIE_NAME,
];

export async function POST(request: Request) {
  const cookieStore = await cookies();
  let loginType: string | null = null;
  try {
    const body = await request.json();
    loginType = body.login_type ?? null;
  } catch {
    // no body — revoke every portal session
  }

  const cookieNames =
    loginType === "admin" || loginType === "retreat" || loginType === "normal"
      ? [refreshCookieName(loginType)]
      : ALL_REFRESH_COOKIES;

  // Revoke server-side before clearing the cookie so a copied token stops
  // working. Failures are ignored: the cookie must be cleared regardless.
  const revocations = cookieNames
    .map((name) => cookieStore.get(name)?.value)
    .filter((token): token is string => Boolean(token))
    .map((refreshToken) =>
      fetch(`${SERVER_API_BASE_URL}/auth/logout/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }).catch(() => undefined)
    );
  await Promise.allSettled(revocations);

  for (const name of cookieNames) {
    cookieStore.delete(name);
  }

  return NextResponse.json({
    data: null,
    message: "Logged out successfully",
    meta: null,
  });
}
