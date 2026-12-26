'use client';

import { ArrowUpRight } from 'lucide-react';
import { DEMO_ACCOUNT_HINTS, DEMO_INITIAL_PASSWORDS } from '@/lib/demo/seed-data';

/**
 * TEMPORARY DEVELOPMENT-ONLY COMPONENT
 * To remove demo credentials from the login page for production:
 * 1. Remove <DemoCredentialsCard ... /> from `src/app/admin/login/page.tsx`.
 * 2. Delete this file (`src/components/demo-credentials-card.tsx`).
 */
export function DemoCredentialsCard({
  onSelect,
}: {
  onSelect: (email: string, password: string) => void;
}) {
  const accounts = DEMO_ACCOUNT_HINTS.map((hint) => ({
    ...hint,
    password:
      DEMO_INITIAL_PASSWORDS.find((p) => p.userId === hint.userId)?.initialPassword ?? '',
  }));

  return (
    <section
      aria-label="Temporary demo login credentials"
      className="mt-4 rounded-2xl border border-dashed border-[#c7d6cf] bg-white/80 p-4 shadow-sm"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-brand-700">
          Demo Credentials (Temporary)
        </span>
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200/70">
          Remove before launch
        </span>
      </div>

      <div className="space-y-2">
        {accounts.map((acc) => (
          <button
            key={acc.userId}
            type="button"
            onClick={() => onSelect(acc.email, acc.password)}
            className="group flex w-full items-center justify-between gap-3 rounded-xl border border-[#e5ede9] bg-[#f8fbf9] px-3 py-2.5 text-left transition hover:border-brand-300 hover:bg-brand-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <div className="min-w-0 text-xs">
              <div className="font-semibold text-[#123b33]">{acc.label}</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600">
                {acc.email} &middot; <span className="text-[#165445]">{acc.password}</span>
              </div>
            </div>
            <ArrowUpRight
              size={14}
              className="shrink-0 text-slate-300 transition group-hover:text-brand-600"
            />
          </button>
        ))}
      </div>
    </section>
  );
}
