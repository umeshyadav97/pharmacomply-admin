'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Clock3,
  Eye,
  EyeOff,
  FileCheck2,
  Globe,
  Lock,
  PackageCheck,
} from 'lucide-react';
import { useWorkspace } from '@/components/auth-provider';
import { useToast } from '@/components/toast-provider';
import { Btn } from '@/components/ui';
import { DemoCredentialsCard } from '@/components/demo-credentials-card';
import { isLocalDemoMode } from '@/lib/supabase/config';
import { validateLoginInput } from '@/lib/validation/schemas';

const INPUT_CLASS =
  'h-11 w-full rounded-xl border border-[#d4e0da] bg-white px-3.5 text-sm text-[#123b33] placeholder:text-slate-400 outline-none transition-colors hover:border-[#b6cbc1] focus:border-brand-600 focus:ring-2 focus:ring-brand-500/15';

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const { ready, configError, connectionError, session, sessionExpired, clearSessionExpiredNotice, login } = useWorkspace();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (ready && session) {
      router.replace('/admin');
    }
  }, [ready, session, router]);

  useEffect(() => {
    if (configError) {
      toast.error('Configuration error', configError);
    } else if (connectionError) {
      toast.error('Connection error', connectionError);
    }
  }, [configError, connectionError, toast]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = validateLoginInput({ email, password });
    if (!parsed.success) {
      setErrors(parsed.errors);
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      const result = await login(parsed.data.email, parsed.data.password);
      if (!result.success) {
        const msg = result.error ?? 'Invalid email or password. Please try again.';
        setFormError(msg);
        toast.error('Login failed', msg);
        return;
      }
      toast.success('Welcome back', 'Signed into your PharmaComply workspace.');
      router.replace('/admin');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-[#f6f9f7]">
      {/* Left Brand Panel (hidden on mobile, compact on tablet, balanced on desktop) */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-[#0f332c] p-8 text-white md:flex md:w-[42%] lg:w-[48%] lg:p-12 xl:p-14">
        {/* Subtle geometric healthcare background treatment */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.06]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <pattern id="pc-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path
                d="M 48 0 L 0 0 0 48"
                fill="none"
                stroke="#ffffff"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#pc-grid)" />
        </svg>

        {/* Minimal abstract pharmacy emblem watermark */}
        <svg
          aria-hidden="true"
          viewBox="0 0 240 240"
          className="pointer-events-none absolute -bottom-16 -right-16 h-72 w-72 text-emerald-300/[0.06] lg:h-80 lg:w-80"
          fill="currentColor"
        >
          <rect x="88" y="20" width="64" height="200" rx="18" />
          <rect x="20" y="88" width="200" height="64" rx="18" />
        </svg>

        {/* Top Brand Mark */}
        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/pharmacomply-logo.png"
            alt="PharmaComply"
            className="h-10 w-10 shrink-0 object-contain drop-shadow-sm"
          />
          <div>
            <span className="block text-lg font-bold leading-tight tracking-tight text-white">
              PharmaComply
            </span>
            <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-200/75">
              Admin Portal
            </span>
          </div>
        </div>

        {/* Center Narrative */}
        <div className="relative z-10 my-auto max-w-md py-10">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-300/90">
            Pharmacy Management Platform
          </p>
          <h1 className="mt-4 text-3xl font-semibold leading-[1.18] tracking-tight text-white lg:text-[40px]">
            Manage your pharmacy with confidence.
          </h1>
          <p className="mt-5 text-sm leading-6 text-emerald-100/80 lg:text-[15px]">
            PharmaComply helps pharmacy owners manage medicine availability, pharmacy information,
            drug licences, and public website details in one organized workspace.
          </p>

          <ul className="mt-8 space-y-3 border-t border-white/10 pt-6 text-xs text-emerald-100/85 lg:text-[13px]">
            <li className="flex items-center gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/10 text-emerald-200">
                <PackageCheck size={15} />
              </span>
              <span>Real-time medicine stock &amp; availability tracking</span>
            </li>
            <li className="flex items-center gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/10 text-emerald-200">
                <FileCheck2 size={15} />
              </span>
              <span>Drug licence &amp; pharmacist record management</span>
            </li>
            <li className="flex items-center gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/10 text-emerald-200">
                <Globe size={15} />
              </span>
              <span>Public pharmacy profile &amp; counter QR access</span>
            </li>
          </ul>
        </div>

        {/* Subtle Footer */}
        <div className="relative z-10 text-xs text-emerald-200/55">
          &copy; {new Date().getFullYear()} PharmaComply. All rights reserved.
        </div>
      </aside>

      {/* Right Login Panel */}
      <main className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-[420px]">
          {/* Compact mobile brand header */}
          <div className="mb-8 flex items-center justify-center gap-2.5 md:hidden">
            <img
              src="/pharmacomply-logo.png"
              alt="PharmaComply"
              className="h-9 w-9 shrink-0 object-contain"
            />
            <div className="text-left">
              <span className="block text-base font-bold leading-tight tracking-tight text-[#123b33]">
                PharmaComply
              </span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                Admin Portal
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e2ebe7] bg-white p-7 shadow-[0_12px_36px_rgba(18,59,51,0.06)] sm:p-9">
            <div className="mb-6">
              <div className="mb-4 hidden h-10 w-10 md:block">
                <img
                  src="/pharmacomply-logo.png"
                  alt="PharmaComply"
                  className="h-10 w-10 object-contain"
                />
              </div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#123b33]">
                Welcome back
              </h2>
              <p className="mt-1.5 text-sm text-slate-500">
                Sign in to your PharmaComply workspace.
              </p>
            </div>

            {(configError || connectionError) && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-5 text-rose-800"
              >
                <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                <span>{configError || connectionError}</span>
              </div>
            )}

            {sessionExpired && (
              <div
                role="status"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-5 text-amber-900"
              >
                <Clock3 size={15} className="mt-0.5 shrink-0 text-amber-600" />
                <span>Your session has expired. Please sign in again to continue.</span>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-5 text-rose-800"
              >
                <AlertCircle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1.5 block text-[13px] font-medium text-[#1b3c35]"
                >
                  Email address
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                    clearSessionExpiredNotice();
                  }}
                  placeholder="name@pharmacy.com"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={errors.email ? 'login-email-error' : undefined}
                  className={INPUT_CLASS}
                />
                {errors.email && (
                  <p id="login-email-error" className="mt-1.5 text-xs font-medium text-rose-600">
                    {errors.email}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-[13px] font-medium text-[#1b3c35]"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                    }}
                    placeholder="Enter your password"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={errors.password ? 'login-password-error' : undefined}
                    className={`${INPUT_CLASS} pr-11`}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#123b33] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {errors.password && (
                  <p id="login-password-error" className="mt-1.5 text-xs font-medium text-rose-600">
                    {errors.password}
                  </p>
                )}
              </div>

              <div className="pt-1.5">
                <Btn
                  type="submit"
                  loading={submitting}
                  className="h-11 w-full bg-[#165445] text-sm font-semibold hover:bg-[#114236] focus-visible:ring-[#165445]"
                >
                  {!submitting && <Lock size={15} />}
                  {submitting ? 'Signing in...' : 'Sign in'}
                </Btn>
              </div>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-[#eef3f1] pt-5 text-[11px] text-slate-400">
              <Lock size={12} />
              <span>Secure access for authorized pharmacy accounts</span>
            </div>
          </div>

          {/* Shown strictly in explicit local_demo mode — never mixed with Supabase accounts */}
          {isLocalDemoMode() && (
            <DemoCredentialsCard
              onSelect={(demoEmail, demoPassword) => {
                setEmail(demoEmail);
                setPassword(demoPassword);
                setErrors({});
                setFormError(null);
                clearSessionExpiredNotice();
              }}
            />
          )}
        </div>
      </main>
    </div>
  );
}
