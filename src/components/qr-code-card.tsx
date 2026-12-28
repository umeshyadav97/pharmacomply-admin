'use client';

import { useMemo } from 'react';
import { generateQrMatrix } from '@/lib/qr';

const QUIET_ZONE = 3;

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
  const { viewSize, pathData } = useMemo(() => {
    const matrix = generateQrMatrix(value || 'https://pharmacomply.example');
    let d = '';
    for (let r = 0; r < matrix.length; r += 1) {
      for (let c = 0; c < matrix.length; c += 1) {
        if (matrix[r][c]) {
          d += `M${c + QUIET_ZONE},${r + QUIET_ZONE}h1v1h-1z`;
        }
      }
    }
    return { viewSize: matrix.length + QUIET_ZONE * 2, pathData: d };
  }, [value]);

  return (
    <div
      className={className}
      style={{ width: size, height: size }}
      aria-label={`QR code for ${value}`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        shapeRendering="crispEdges"
        className="h-full w-full"
        role="img"
        aria-hidden="true"
      >
        <rect width={viewSize} height={viewSize} fill={bg} />
        <path d={pathData} fill={fg} />
      </svg>
    </div>
  );
}
