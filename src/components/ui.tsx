'use client';

import {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
  useEffect,
} from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, X } from 'lucide-react';
import { AnimatedNumber } from '@/components/animated-number';
import { cn } from '@/lib/utils';

export function Title({
  title,
  desc,
  eyebrow,
  action,
}: {
  title: string;
  desc?: string;
  eyebrow?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        {eyebrow && (
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-brand-600">
            {eyebrow}
          </div>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-[#123b33] md:text-[28px]">
          {title}
        </h1>
        {desc && <p className="mt-1.5 max-w-2xl text-sm text-slate-500">{desc}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2.5">{action}</div>}
    </div>
  );
}

export function Card({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'rounded-2xl border border-[#e4ece8] bg-white p-5 shadow-soft transition-[border-color,box-shadow] duration-200 ease-out',
        className,
      )}
    >
      {children}
    </section>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'sm' | 'md';

export interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  secondary?: boolean;
  loading?: boolean;
}

export function Btn({
  children,
  variant,
  size = 'md',
  secondary = false,
  loading = false,
  className,
  disabled,
  type = 'button',
  ...props
}: BtnProps) {
  const resolvedVariant: ButtonVariant = variant ?? (secondary ? 'secondary' : 'primary');
  const styles: Record<ButtonVariant, string> = {
    primary:
      'bg-brand-600 text-white hover:bg-brand-700 hover:shadow-md focus-visible:ring-brand-500 shadow-sm',
    secondary:
      'border border-[#d5e0db] bg-white text-[#18332d] hover:border-[#bdd0c8] hover:bg-[#f4f8f6] focus-visible:ring-brand-500',
    danger:
      'bg-rose-600 text-white hover:bg-rose-700 hover:shadow-md focus-visible:ring-rose-500 shadow-sm',
    ghost: 'text-slate-600 hover:bg-[#f1f6f4] hover:text-[#123b33] focus-visible:ring-brand-500',
  };
  const sizes: Record<ButtonSize, string> = {
    sm: 'px-3 py-1.5 text-xs rounded-lg gap-1.5',
    md: 'px-4 py-2.5 text-sm rounded-xl gap-2',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-semibold transition-all duration-[160ms] ease-out active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100 disabled:hover:shadow-none',
        styles[resolvedVariant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 size={15} className="animate-spin" />}
      {children}
    </button>
  );
}

export type BadgeTone = 'green' | 'amber' | 'rose' | 'slate' | 'blue' | 'teal';

export function Badge({
  children,
  tone = 'slate',
  dot = false,
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}) {
  const tones: Record<BadgeTone, string> = {
    green: 'bg-emerald-50 text-emerald-700 ring-emerald-200/70',
    teal: 'bg-brand-50 text-brand-700 ring-brand-100',
    amber: 'bg-amber-50 text-amber-800 ring-amber-200/70',
    rose: 'bg-rose-50 text-rose-700 ring-rose-200/70',
    blue: 'bg-sky-50 text-sky-700 ring-sky-200/70',
    slate: 'bg-slate-100 text-slate-600 ring-slate-200/80',
  };
  const dotColors: Record<BadgeTone, string> = {
    green: 'bg-emerald-500',
    teal: 'bg-brand-600',
    amber: 'bg-amber-500',
    rose: 'bg-rose-500',
    blue: 'bg-sky-500',
    slate: 'bg-slate-400',
  };

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap',
        tones[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dotColors[tone])} />}
      {children}
    </span>
  );
}

export function Field({
  label,
  error,
  hint,
  required,
  children,
  className,
}: {
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-[#23433c]">
        <span>{label}</span>
        {required && <span className="text-rose-500">*</span>}
      </label>
      {children}
      {error ? (
        <p className="pc-error-enter mt-1 text-xs font-medium text-rose-600">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
}

const controlBase =
  'w-full rounded-xl border border-[#d5e0db] bg-white px-3.5 py-2.5 text-sm text-[#18332d] placeholder:text-slate-400 outline-none transition-[border-color,box-shadow,background-color] duration-150 ease-out hover:border-[#bccfc7] focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 disabled:bg-slate-50 disabled:text-slate-500 disabled:hover:border-[#d5e0db]';

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlBase, className)} {...props} />;
}

export function Select({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(controlBase, 'pr-8', className)} {...props}>
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(controlBase, 'min-h-[96px] resize-y', className)} {...props} />;
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  description?: string;
}) {
  return (
    <label
      className={cn(
        'flex items-start justify-between gap-4 rounded-xl border border-[#e6eeea] bg-[#fafcfb] p-3.5',
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-brand-100',
      )}
    >
      {(label || description) && (
        <div>
          {label && <div className="text-sm font-semibold text-[#18332d]">{label}</div>}
          {description && <div className="mt-0.5 text-xs text-slate-500">{description}</div>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
          checked ? 'bg-brand-600' : 'bg-slate-200',
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-200 ease-in-out',
            checked ? 'translate-x-5' : 'translate-x-0',
          )}
        />
      </button>
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="pc-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-[#0c211c]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'pc-modal-enter flex max-h-[90vh] w-full flex-col rounded-2xl border border-[#e4ece8] bg-white shadow-2xl',
          maxWidth,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#eaf1ed] px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-[#123b33]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <X size={18} />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#eaf1ed] bg-[#fafcfb] px-6 py-4 rounded-b-2xl">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="max-w-md"
      footer={
        <>
          <Btn secondary onClick={onClose} disabled={loading}>
            Cancel
          </Btn>
          <Btn
            variant={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Btn>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <div
          className={cn(
            'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
            danger ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600',
          )}
        >
          <AlertTriangle size={20} />
        </div>
        <p className="pt-1 text-sm leading-6 text-slate-600">{message}</p>
      </div>
    </Modal>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
        {icon}
      </div>
      <h3 className="text-base font-bold text-[#123b33]">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-slate-500">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = 'Loading workspace...' }: { label?: string }) {
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-slate-500">
      <Loader2 size={24} className="animate-spin text-brand-600" />
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
      <div className="flex items-center gap-2.5">
        <AlertTriangle size={18} className="shrink-0 text-rose-600" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Btn size="sm" secondary onClick={onRetry}>
          Retry
        </Btn>
      )}
    </div>
  );
}

export function DemoNotice({
  text = 'Seeded local demo data · Changes persist only in this browser until Supabase is connected.',
  className,
}: {
  text?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-xl border border-brand-100 bg-brand-50/70 px-3.5 py-2 text-xs font-medium text-brand-700',
        className,
      )}
    >
      <CheckCircle2 size={14} className="shrink-0" />
      <span>{text}</span>
    </div>
  );
}

export function UnauthorizedScreen({
  title = 'Access restricted',
  description = 'Your current role does not have permission to view this module. Contact your Pharmacy Admin or Super Admin if you need access.',
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Card className="mx-auto my-8 max-w-xl py-12 text-center">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-amber-50 text-amber-700">
        <ShieldAlert size={28} />
      </div>
      <h2 className="text-xl font-bold text-[#123b33]">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-500">{description}</p>
      {action && <div className="mt-6 flex justify-center gap-2.5">{action}</div>}
    </Card>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'brand',
  badge,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: ReactNode;
  tone?: 'brand' | 'amber' | 'rose' | 'blue';
  badge?: string;
}) {
  const iconTone = {
    brand: 'bg-brand-50 text-brand-700',
    amber: 'bg-amber-50 text-amber-700',
    rose: 'bg-rose-50 text-rose-700',
    blue: 'bg-sky-50 text-sky-700',
  }[tone];

  return (
    <Card className="flex flex-col justify-between">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-500">{label}</div>
          <div className="mt-2.5 text-3xl font-bold tracking-tight text-[#123b33] tabular-nums">
            {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
          </div>
        </div>
        <div className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', iconTone)}>
          {icon}
        </div>
      </div>
      {(hint || badge) && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500">
          <span className="truncate">{hint}</span>
          {badge && <span className="shrink-0 font-semibold text-brand-700">{badge}</span>}
        </div>
      )}
    </Card>
  );
}
