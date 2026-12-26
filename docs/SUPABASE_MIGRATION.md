# Supabase Migration Guide

PharmaComply Admin is currently built with a **local-first development architecture**. All UI components depend strictly on repository interfaces and an interchangeable `AuthProvider` interface — **never** directly on `localStorage`.

> **Important Security Disclaimer:** The current localStorage implementation is strictly for local UI/workflow development and demos. It does **not** provide real authentication, authorization, tenant isolation, encryption, or tamper-proof audit logs. Never store real patient, pharmacy, licence, or credential data until Supabase Auth, PostgreSQL RLS, and private Storage buckets are implemented and verified.

---

## Architecture Overview

```text
UI Components (src/app/admin/**)
        │
        ▼
WorkspaceProvider (src/components/auth-provider.tsx)
        │
        ├── AuthProvider Interface (src/lib/auth/auth-provider.ts)
        │       └── Today: LocalAuthProvider (local-auth-provider.ts)
        │       └── Future: SupabaseAuthProvider (supabase-auth-provider.ts)
        │
        └── RepositoryContainer (src/lib/repositories/index.ts)
                └── Today: Local*Repository (src/lib/repositories/local/*)
                └── Future: Supabase*Repository (src/lib/repositories/supabase/*)
```

---

## Step-by-Step Migration

### 1. Provision Supabase & Environment Variables
1. Create a Supabase project (do **not** commit credentials to git).
2. Add the following to `.env.local`:
   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
   ```
3. Keep `SUPABASE_SERVICE_ROLE_KEY` strictly server-side (never `NEXT_PUBLIC_`).

### 2. Review & Extend Database Schema
Start from `supabase/schema.sql` and add:
- **Pharmacies**: `city`, `state`, `opening_hours`, `about`, `profile_image_path`, `is_active`, `onboarding_status`, `website` (JSONB or normalized `pharmacy_website_settings` table).
- **Medicines**: `batch_number`, `manufacturer`, `low_stock_threshold`, `price`, `status`, `created_at`.
- **Pharmacists**: `phone`, `email`, `registration_valid_until`, `is_primary`, `status`, `updated_at`.
- **Roles & Permissions**: Normalize `roles` table (`id`, `name`, `slug`, `description`, `is_system`, `is_platform_wide`) + `role_permissions(role_id, permission_key)` to support custom roles created in the UI.
- **Settings**: `pharmacy_preferences` and `account_preferences` tables.
- **Audit Logs**: Make `audit_logs` append-only (`INSERT` via trigger or server action; disable `UPDATE`/`DELETE` policies for non-service roles).

### 3. Replace `LocalAuthProvider` with `SupabaseAuthProvider`
Create `src/lib/auth/supabase-auth-provider.ts` implementing `AuthProvider`:
- `login()` → `supabase.auth.signInWithPassword({ email, password })`
- `logout()` → `supabase.auth.signOut()`
- `getSession()` → `supabase.auth.getSession()` (prefer server-side verification via `getUser()` in middleware/Server Components)
- `refreshSession()` → `supabase.auth.refreshSession()`
- Remove `src/lib/demo/seed-data.ts` credentials completely and provision real users via invite flows (`auth.admin.inviteUserByEmail` inside a trusted server endpoint).

### 4. Implement `Supabase*Repository` Classes
Create `src/lib/repositories/supabase/` implementing every interface in `src/lib/repositories/interfaces/`:
- `SupabasePharmacyRepository`
- `SupabaseMedicineRepository`
- `SupabasePharmacistRepository`
- `SupabaseUserRepository`
- `SupabaseRoleRepository`
- `SupabaseAuditRepository`
- `SupabaseSettingsRepository`

Update only `src/lib/repositories/index.ts` to instantiate the `Supabase*` repositories. UI components require **zero** structural changes.

### 5. Private Supabase Storage for Documents & Images
Currently, uploaded files are stored as small Base64 Data URLs in localStorage.
For production:
- Create **private** Storage buckets:
  - `pharmacy-licences` (restricted to `super_admin` and matching `pharmacy_id`)
  - `pharmacist-certificates` (restricted to `super_admin` and matching `pharmacy_id`)
- Create a **public** or signed-URL bucket:
  - `pharmacy-assets` (for storefront profile images)
- Store only `file_path` in PostgreSQL and generate short-lived signed URLs for previews.

### 6. Row Level Security (RLS) & Server Enforcement
- Enforce tenant isolation (`pharmacy_id = current_pharmacy_id()`) on **every** table (`pharmacies`, `medicines`, `pharmacists`, `documents`, `audit_logs`, `pharmacy_preferences`).
- Enforce permission-aware policies using a SQL helper such as `public.has_permission(permission_key text)`.
- Restrict `super_admin` role assignment and custom role edits to trusted server-side logic only.
- Remove client-only assumptions around `previewRoleId` — role preview must never mutate JWT claims, cookies, or database rows.
- Add automated integration tests verifying that a `pharmacy_admin` or `staff` account from Pharmacy A cannot read, update, or delete Pharmacy B's records.

### 7. Audit Logging Triggers
Replace client-side `repositories.audit.log(...)` calls for sensitive tables with PostgreSQL `AFTER INSERT / UPDATE / DELETE` triggers recording `auth.uid()`, `old` / `new` JSONB diffs, and timestamps inside `public.audit_logs`.

### 8. Next.js Middleware & Server Session Checks
Add `src/middleware.ts` using `@supabase/ssr` to refresh auth cookies and redirect unauthenticated users to `/admin/login` on the server before protected routes render.

---

## Local Storage Keys Used Today (Demo Only)

| Key | Purpose |
| --- | --- |
| `pharmacomply:meta` | Schema version & seeded/reset timestamps |
| `pharmacomply:auth` | Current local demo session record |
| `pharmacomply:pharmacies` | Pharmacies, profile fields, drug licence metadata, website settings |
| `pharmacomply:medicines` | Per-pharmacy medicine inventory items |
| `pharmacomply:pharmacists` | Appointed pharmacists & certificate metadata |
| `pharmacomply:users` | Demo user directory & invitation records |
| `pharmacomply:roles` | System & custom roles + permission key arrays |
| `pharmacomply:audit` | Demo activity logs & diffs (capped at 300 entries) |
| `pharmacomply:settings` | Pharmacy preferences, account preferences, sidebar UI state |
