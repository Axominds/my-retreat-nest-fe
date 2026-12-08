<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Frontend — Agent Guide

Next.js 16.2 · React 19.2 · TypeScript strict · Tailwind CSS v4 · pnpm

## Commands

Run from `my_retreat_nest_fe/`.

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Dev server | `pnpm dev` |
| Lint | `pnpm lint` |
| Typecheck | `pnpm exec tsc --noEmit` |
| Build | `pnpm build` |

There is no test runner; do not invent a test command. Start the backend before the frontend — tenant routing depends on it.

## Layout

```text
src/
├── app/
│   ├── page.tsx, retreats/, blogs/, wishlist/, account/   # public
│   ├── login/, signup/, forgot-password/, reset-password/
│   ├── admin/                                            # apex admin portal
│   ├── sites/[slug]/                                     # tenant public site
│   ├── sites/[slug]/admin/                               # tenant admin portal
│   └── api/auth/                                         # BFF route handlers
├── components/
│   ├── ui/                                               # shadcn/Base UI primitives
│   ├── layout/, retreats/, retreat-sections/, reviews/, wishlist/
│   ├── admin/, tenant/, tenant-site/, auth/, blogs/, account/
├── lib/
│   ├── api/                                              # one module per domain
│   ├── constants.ts, tenant-host.ts, tenant.ts, utils.ts
│   └── format-currency.ts, geocoding.ts, rich-text.ts
├── hooks/                                                # use-auth, use-wishlist, use-reviews, use-debounce
└── types/                                                # domain types mirroring backend serializers
```

`src/proxy.ts` is the tenant router (Next 16 renamed `middleware.ts` to `proxy.ts`). It validates the host against `GET /retreats/validate/` and rewrites to `/sites/[slug]`.

## Data fetching and API

- All backend calls go through `src/lib/api/*`; don't scatter `fetch` in components.
- The shared client in `src/lib/api/client.ts` handles the envelope, `Authorization`, 401 refresh, and `ApiError`.
- List endpoints are paginated: `?page=&page_size=`; read `meta` for `total`, `total_pages`, `page_size`, `page`.
- Prefer server components for read-heavy public pages. Add `"use client"` only for interaction (filters, wishlist toggle, forms, uploads, modals).
- Backend field names are the contract. Read the matching serializer before adding or changing a type in `src/types/`.

## Auth and portals

Three portals, each with its own access-token slot and refresh cookie:

| Portal | Entry | Access token key | Refresh cookie |
|---|---|---|---|
| normal | `/login` | `access_token_normal` | `refresh_token_normal` |
| admin | `/admin/login` | `access_token_admin` | `refresh_token_admin` |
| retreat | `<slug>.<root>/admin/login` | `access_token_retreat` | `refresh_token_retreat` |

- The BFF (`src/app/api/auth/*`) sets the httpOnly refresh cookie. Login returns only the access token; refresh returns a new pair and rotates the cookie, but the client stores only the access token.
- `AuthProvider` restores the session for the current route from the refresh cookie (tenant admin → `retreat`, apex admin → `admin`, otherwise `admin` then `normal`) and activates the matching slot.
- Never store refresh tokens in localStorage or share access tokens across portals.
- Protected pages redirect in the layout; backend authorization is still the source of truth.

## Security

Read [`../docs/security.md`](../docs/security.md) before changing auth, tenant routing, uploads, rich text, headers, or API payloads. The PR gate is [`../docs/security-checklist.md`](../docs/security-checklist.md).

- Refresh tokens stay in httpOnly cookies. The BFF never echoes a refresh token to client JavaScript (SEC-005 fixed); the API returns it only to the BFF.
- Access tokens live only in memory (`src/lib/api/client.ts`) and are restored through the refresh cookie after a page load (SEC-006 fixed). Never write them to `localStorage` or `sessionStorage`.
- Never put secrets in `NEXT_PUBLIC_*`; they are shipped to the browser.
- `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_ROOT_DOMAIN`, and `NEXT_PUBLIC_APP_URL` are configuration, not trust boundaries.
- `API_INTERNAL_BASE_URL` is the server-side backend URL used by the BFF and `src/proxy.ts`; Compose sets it to `http://backend:8000`. Keep it server-only — never rename it to `NEXT_PUBLIC_*`.
- Tenant context comes from `src/proxy.ts` or `resolveTenantContext`, which validates the slug against the backend. Inbound `x-tenant-*` headers are stripped and must never be reintroduced as a source of tenant identity (SEC-012 fixed).
- Rich text goes through `SafeHtml`/DOMPurify. Never pass unsanitized HTML to `dangerouslySetInnerHTML`.
- Client-side upload checks are UX only. The backend must enforce type, magic bytes, and size (SEC-009).
- Public pages request `is_published=true`; the backend also enforces it and returns `404` for drafts unless the caller is an admin or owning retreat staff (SEC-011 fixed).
- Security headers live in `src/proxy.ts` (nonce CSP) and `next.config.ts` (HSTS, nosniff, Referrer-Policy, Permissions-Policy, frame protection). Do not add third-party scripts, inline event handlers, or remote iframes without updating the CSP.
- Errors shown to users must not include backend internals; surface a generic message and keep details in the console/logs.

## UI conventions

- Use the Tailwind v4 tokens in `src/app/globals.css` (`bg-primary`, `text-muted-foreground`, `border-border`, ...). Never hardcode colors.
- Required form fields use a red asterisk: `<span className="text-destructive">*</span>`.
- Every async surface handles loading, empty, error, and success.
- Reuse `components/ui/` primitives and nearby feature components before creating new patterns.
- Keep large pages modular: hero, gallery, reviews, and booking sidebar live in `components/retreat-sections/` or `components/tenant-site/`.

## Gotchas

- **Next 16:** `params` and `searchParams` are Promises; `proxy.ts` replaces `middleware.ts`; read `node_modules/next/dist/docs/` before using an unfamiliar API.
- `next-env.d.ts` is generated — don't edit it.
- Both `package-lock.json` and `pnpm-lock.yaml` exist. Use pnpm; do not add or update npm/yarn lockfiles.
- `next.config.ts` only allows remote images from `http://localhost:8000`. Update `images.remotePatterns` when the API host changes.
- Tenant admin URLs are host-scoped: the browser sees `/admin/...`, the server rewrites to `/sites/[slug]/admin/...`. Never leak `/sites/` into tenant-facing links.
- Keep the `<!-- BEGIN:nextjs-agent-rules -->` block intact when editing this file.

## Definition of done

- `pnpm lint` passes.
- `pnpm exec tsc --noEmit` passes.
- `pnpm build` succeeds.
- With the backend running, smoke the changed page at the apex and, if relevant, a tenant subdomain.
- Report any assumption about backend fields and verify it against the serializer.
- For auth/tenant changes: the authorization matrix in `docs/security.md` §9 still passes; no token is exposed to client JavaScript beyond the access token.
- For rich text/uploads: XSS and rejected-file cases behave as expected.
- No new critical/high security finding is left unrecorded in the risk register.

## Read next

- `frontend-dev` skill — [`../.opencode/skills/frontend-dev/SKILL.md`](../.opencode/skills/frontend-dev/SKILL.md)
- `react-best-practices` skill — [`../.opencode/skills/react-best-practices/SKILL.md`](../.opencode/skills/react-best-practices/SKILL.md) (performance work)
- `../docs/api-contract.md`
- `../docs/auth-and-tenancy.md`
- `../docs/security.md`
- `../docs/security-checklist.md`
- `../docs/architecture.md`
- `../docs/frontend-playbooks.md`
