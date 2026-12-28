# PharmaComply — Mandatory Security & Privacy Checklist

This checklist tracks PharmaComply Admin Portal compliance against the mandatory security and privacy standards. Update it whenever auth, API, database, Storage, or privacy behavior changes.

> **Status Legend**
> - **Verified**: Confirmed directly in code/config.
> - **Hardened**: Fixed/tightened during the latest security pass.
> - **Pending**: Requires manual migration, Cloudflare config, or future work.
> - **External**: Lives in the separate public website repository (`pharmacomply-health`) or Supabase dashboard.

---

## 1. Authentication

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Use Supabase Auth for all real user authentication | Verified | `src/lib/auth/supabase-auth-provider.ts`, `src/middleware.ts` |
| Never store plain-text passwords / no password columns | Verified | Supabase Auth manages credentials; `public.profiles` stores zero password fields |
| Never return passwords or auth tokens in API responses | Verified | API routes return mapped profile/record fields only |
| Secure HTTP-only session cookies & SSR refresh | Verified | `@supabase/ssr` cookie handling in `src/middleware.ts` and `src/lib/supabase/server.ts` |
| Server-side session validation for protected ops | Verified | `getUser()` called in middleware and all `/api/admin/*` handlers |
| Suspended user (`banned_until`) check across all API routes | Hardened | Exported `isAuthUserBanned()` in `src/lib/supabase/server.ts`; added to `change-password`, `audit`, `audit/login`, and `geocode` |
| Brute-force protection / rate limiting | Hardened / Pending | In-isolate `checkRateLimit()` in `src/lib/security.ts` applied to `change-password`, `owners` POST, `reset-password`, `audit/login`, `geocode`. **Pending:** configure Cloudflare WAF Rate Limiting rules for distributed enforcement across Worker isolates |
| Verify current password before password change | Verified / Hardened | `src/app/api/admin/account/change-password/route.ts` verifies with ephemeral client, enforces 8–128 char length, rejects reusing same password |

## 2. Authorization & Tenant Isolation

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Strictly two roles: `super_admin` and `pharmacy_owner` | Verified | `CallerProfile` in `src/lib/supabase/server.ts` |
| Verify role and pharmacy assignment server-side | Verified | `requireSuperAdmin()` & `requirePharmacyAccess()` load `public.profiles` via verified `user.id` |
| Never trust browser-supplied role or `pharmacyId` | Verified | Mutations verify against DB row and caller profile |
| PostgreSQL RLS tenant isolation | Pending Review | Earlier live test confirmed cross-pharmacy `UPDATE` is blocked; verify `SELECT` policies restrict `is_public = false` medicines and `status = 'inactive'` pharmacies from non-owners |
| Separate public website RLS review | External | Review alongside `pharmacomply-health` queries before launch |

## 3. Service-Role Key & Secrets

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Service-role key strictly server-side | Verified | Only referenced in `src/lib/supabase/admin.ts` (throws if `window !== 'undefined'`) and server API routes |
| Zero secrets in `NEXT_PUBLIC_*` | Verified | Only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_DATA_PROVIDER`, site URLs |
| `.env*` and `.dev.vars*` ignored by Git | Verified | Excluded via `.gitignore` |
| Separate dev and prod credentials & Worker secrets | Pending | Confirm `wrangler secret put SUPABASE_SERVICE_ROLE_KEY` on Cloudflare Workers prod |
| Never log secrets, passwords, tokens | Verified | `redactAuditData()` / `sanitizeJson()` strip sensitive keys |

## 4. API Security

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Authenticate every protected request | Hardened | Added `getUser()` + `isAuthUserBanned()` to `/api/geocode` in `supabase` mode |
| CSRF protection on cookie-authenticated mutations | Hardened | `enforceSameOrigin()` in `src/lib/security.ts` applied to all `POST`/`PATCH`/`DELETE` routes |
| Prevent password-reset host/origin header poisoning | Hardened | `getTrustedSiteOrigin()` replaces untrusted `request.headers.get('origin')` in `owners/[id]/reset-password` |
| Safe error messages (no DB internals / stack traces) | Hardened | Replaced raw DB/auth error strings with generic client messages + server-side `console.error` across hardened routes |
| Mass assignment prevention | Verified | Explicit field allow-lists in `website`, `owners`, `status`, and `change-password` routes |
| Atomic rollback on multi-step owner creation | Verified | `POST /api/admin/owners` deletes newly created Auth user if `public.profiles` insert fails |
| Resolve Owner `DELETE` product decision | Pending Decision | `DELETE /api/admin/owners/[id]` pre-exists; confirm whether to keep or retire before `src/services/` Stage 3 |

## 5. Database Security

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Append-only `public.audit_logs` migration | Hardened / Pending Apply | `supabase/migrations/20261228_create_audit_logs.sql` includes `set search_path = ''`, trigger immutability, RLS, and `revoke all ... from anon` (apply manually) |
| Optional `profiles.phone` migration | Pending Apply | `supabase/migrations/20261228_add_profiles_phone.sql` (apply manually) |
| No `SECURITY DEFINER` unless restricted | Verified | Audit trigger function runs as invoker with `set search_path = ''` |
| Never disable RLS to fix errors | Verified | All server queries preserve RLS; privileged writes restricted to verified server API routes |

## 6. File & Storage Security

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Private buckets for drug licences & pharmacist certificates | Pending Supabase Storage Integration | Currently local/demo document handling; enforce private buckets, MIME/size validation, role/pharmacy Storage RLS policies, and short-lived signed URLs when migrating uploads to Supabase Storage |

## 7. Privacy & Logging

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Sensitive key redaction in audit logs | Verified | `AUDIT_SENSITIVE_KEY_RE` strips password, secret, token, service_role, api_key, authorization, credential, hash |
| Activity log access restricted | Verified / Hardened | Super Admin sees platform-wide; Pharmacy Owner sees own `pharmacy_id` only and does not receive other users' emails |
| Keep private inventory/dispensing fields off public pages | External / Pending Review | Verify in `pharmacomply-health` and `pharmacy_settings` RLS |

## 8. Frontend Security

| Requirement | Status | Evidence / Action Needed |
| :--- | :--- | :--- |
| Eliminate `dangerouslySetInnerHTML` | Hardened | `src/components/qr-code-card.tsx` now renders native React `<svg>` from `generateQrMatrix()` (zero `dangerouslySetInnerHTML` matches in `src/`) |
| Baseline HTTP security headers | Hardened | Added `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` in `next.config.ts` |
| No sensitive credentials in `localStorage` | Verified | Only `local_demo` mode stores non-production demo state via `src/lib/storage/local-storage-adapter.ts` |
| No private data in browser `console.log` | Verified | Scan returned zero `console.log` / `javascript:` / `eval(` matches in `src/` |

## 9. Pre-Completion Security Gate (Every Feature)

Before marking any feature complete:
1. Review **authentication** (unauthenticated & suspended sessions rejected).
2. Review **authorization** (`super_admin` vs assigned `pharmacy_owner` verified server-side).
3. Review **RLS** (cross-pharmacy read/write/update/delete blocked in Postgres).
4. Review **secrets handling** (zero client-exposed secrets, zero secret logs).
5. Review **input validation** (strict types, length/format bounds, allow-listed updates).
6. Review **error handling** (safe generic client messages; details logged server-side only).
7. Test **unauthorized access** (401 unauthenticated, 403 cross-tenant/suspended, 403 cross-origin, 429 rate-limited, `local_demo` vs `supabase` isolation).

## 10. Pending Manual Security Verification

- [ ] Apply `supabase/migrations/20261228_create_audit_logs.sql` and `supabase/migrations/20261228_add_profiles_phone.sql` after SQL review.
- [ ] Audit live RLS `SELECT` policies on `public.pharmacies`, `public.medicines`, `public.drug_licences`, and `public.pharmacists` for non-public / inactive rows.
- [ ] Configure Cloudflare WAF Rate Limiting rules on `/api/admin/*`, `/api/geocode`, and Supabase Auth login endpoints.
- [ ] Verify private Supabase Storage buckets and signed URLs before enabling live document uploads.
- [ ] Run end-to-end negative security tests against staging (`401`, `403`, cross-tenant, suspended user, cross-origin CSRF, rate limits).
