# PharmaComply Admin Starter

A separate, responsive Next.js admin codebase using the PharmaComply green visual direction. It does not connect to or modify the public website repository.

## Included
- Next.js 15 App Router, React 19, TypeScript, Tailwind CSS
- Responsive admin navigation and dashboard
- Inventory demo with search and local add/remove interactions
- Pharmacy profile, drug licence, pharmacist, website/QR, activity and settings screens
- Team management demo and role/permission overview (Super Admin, Pharmacy Admin, Staff)
- Supabase browser client helper and initial multi-tenant SQL schema

## Run
```bash
npm install
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000/admin.

## Important status
This is a UI/codebase starter, not a production-ready SaaS backend. Demo data and add/remove actions are local only. Login is a visual placeholder; invitation emails are not sent; role cards are illustrative and are not security enforcement. Do not enter real pharmacy or licence information until Supabase Auth, server-side authorization, database persistence, storage access policies and audit triggers have been implemented and tested.

## Supabase next steps
1. Create a Supabase project and add URL/anon key to `.env.local`.
2. Review `supabase/schema.sql` before applying it.
3. Implement Supabase Auth sign-in, sign-out, password reset and invitations.
4. Add server-side session checks and permission-aware RLS policies.
5. Create private Storage buckets and policies for licences and pharmacist documents.
6. Replace demo data with database queries and validated server actions.
7. Add audit triggers and test that users cannot access another pharmacy's data.

## Suggested roles
- Super Admin: platform-wide administration and role assignment.
- Pharmacy Admin: manages assigned pharmacy and its staff.
- Staff: only the specific modules/actions granted by the pharmacy admin.

Never rely on client-side role checks for security. Restrict super-admin assignment to a trusted server-side process.
