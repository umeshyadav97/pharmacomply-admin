'use client';

import { useMemo } from 'react';
import { buildQrSvg } from '@/lib/qr';

export function QrCodeSvg({
  value,
  size = 200,
  fg = '#123b33',
  bg = '#ffffff',
  className = '',
}: {
  value: string;
  size?: number;
  fg?: string;
  bg?: string;
  className?: string;
}) {
  const svgMarkup = useMemo(
    () => buildQrSvg(value || 'https://pharmacomply.example', { fg, bg, quietZone: 3 }),
    [value, fg, bg],
  );

  return (
    <div
      className={className}
      style={{ width: size, height: size }}
      aria-label={`QR code for ${value}`}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  );
}
