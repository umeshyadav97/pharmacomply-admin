'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export interface AnimatedNumberProps {
  /** Target numeric value to count toward. */
  value: number;
  /** Animation duration in milliseconds (default: 700ms). */
  duration?: number;
  /** Decimal places to display (default: 0). */
  decimals?: number;
  /** Optional prefix, e.g. "₹". */
  prefix?: string;
  /** Optional suffix, e.g. "%". */
  suffix?: string;
  /** Number formatting locale (default: "en-IN"). */
  locale?: string;
  /** Whether to animate on initial mount from 0 → value (default: true). */
  animateOnMount?: boolean;
  className?: string;
}

/**
 * Reusable smooth KPI count-up / transition component.
 * Uses requestAnimationFrame with cubic ease-out, tabular numerals (no layout jitter),
 * and respects prefers-reduced-motion.
 */
export function AnimatedNumber({
  value,
  duration = 700,
  decimals = 0,
  prefix = '',
  suffix = '',
  locale = 'en-IN',
  animateOnMount = true,
  className,
}: AnimatedNumberProps) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(
    animateOnMount ? 0 : safeTarget,
  );
  const currentRef = useRef<number>(animateOnMount ? 0 : safeTarget);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || duration <= 0) {
      currentRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const startValue = currentRef.current;
    if (startValue === safeTarget) return;

    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Smooth cubic ease-out matching modern SaaS KPI counters.
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = startValue + (safeTarget - startValue) * eased;

      currentRef.current = next;
      setDisplayValue(next);

      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplayValue(safeTarget);
        frameRef.current = null;
      }
    };

    frameRef.current = requestAnimationFrame(step);

    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [safeTarget, duration]);

  const formatted = displayValue.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <span className={cn('tabular-nums', className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
