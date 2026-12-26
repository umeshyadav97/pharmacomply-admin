/**
 * Compact, dependency-free QR Code generator (Byte mode, ECC Level M, Versions 1–6).
 * Handles pharmacy URLs up to 106 UTF-8 bytes cleanly and renders valid SVG/Canvas matrices.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j += 1) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

interface VersionSpec {
  version: number;
  size: number;
  totalDataCodewords: number;
  eccPerBlock: number;
  blocks: number;
  alignment: number[];
}

// ECC Level M specs (ISO/IEC 18004)
const VERSION_SPECS: VersionSpec[] = [
  { version: 1, size: 21, totalDataCodewords: 16, eccPerBlock: 10, blocks: 1, alignment: [] },
  { version: 2, size: 25, totalDataCodewords: 28, eccPerBlock: 16, blocks: 1, alignment: [6, 18] },
  { version: 3, size: 29, totalDataCodewords: 44, eccPerBlock: 26, blocks: 1, alignment: [6, 22] },
  { version: 4, size: 33, totalDataCodewords: 64, eccPerBlock: 18, blocks: 2, alignment: [6, 26] },
  { version: 5, size: 37, totalDataCodewords: 86, eccPerBlock: 24, blocks: 2, alignment: [6, 30] },
  { version: 6, size: 41, totalDataCodewords: 108, eccPerBlock: 16, blocks: 4, alignment: [6, 34] },
];

// Format info bits for ECC Level M (00) + mask 0..7, precomputed with BCH(15,5) and XOR 0x5412
const FORMAT_BITS_M: number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

function chooseSpec(byteLength: number): VersionSpec {
  // Byte mode overhead: 4 bits mode + 8 bits len = 12 bits (+4 terminator = 2 bytes)
  const needed = byteLength + 2;
  for (const spec of VERSION_SPECS) {
    if (needed <= spec.totalDataCodewords) return spec;
  }
  return VERSION_SPECS[VERSION_SPECS.length - 1];
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const maxBytes = spec.totalDataCodewords - 2;
  const payload = bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8); // Character count (versions 1–9)
  for (let i = 0; i < payload.length; i += 1) {
    pushBits(payload[i], 8);
  }

  const maxBits = spec.totalDataCodewords * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = new Uint8Array(spec.totalDataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i * 8 + j];
    }
    codewords[i] = byte;
  }

  let padIdx = 0;
  for (let i = bits.length / 8; i < spec.totalDataCodewords; i += 1) {
    codewords[i] = padIdx % 2 === 0 ? 0xec : 0x11;
    padIdx += 1;
  }

  return codewords;
}

function interleaveCodewords(data: Uint8Array, spec: VersionSpec): number[] {
  const blockDataLen = Math.floor(spec.totalDataCodewords / spec.blocks);
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];

  for (let b = 0; b < spec.blocks; b += 1) {
    const start = b * blockDataLen;
    const block = data.slice(start, start + blockDataLen);
    dataBlocks.push(block);
    eccBlocks.push(rsComputeEcc(block, spec.eccPerBlock));
  }

  const result: number[] = [];
  for (let i = 0; i < blockDataLen; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      result.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < spec.eccPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      result.push(eccBlocks[b][i]);
    }
  }
  return result;
}

function createMatrix(size: number): { modules: boolean[][]; reserved: boolean[][] } {
  const modules = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  return { modules, reserved };
}

function placeFinder(
  modules: boolean[][],
  reserved: boolean[][],
  top: number,
  left: number,
  size: number,
) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      reserved[rr][cc] = true;
      const inOuter = r === 0 || r === 6 || c === 0 || c === 6;
      const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const inBox = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      modules[rr][cc] = inBox && (inOuter || inInner);
    }
  }
}

function placeAlignment(
  modules: boolean[][],
  reserved: boolean[][],
  centerR: number,
  centerC: number,
) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const rr = centerR + r;
      const cc = centerC + c;
      reserved[rr][cc] = true;
      const dist = Math.max(Math.abs(r), Math.abs(c));
      modules[rr][cc] = dist === 0 || dist === 2;
    }
  }
}

function applyFormatBits(modules: boolean[][], size: number, mask: number) {
  const bits = FORMAT_BITS_M[mask];
  for (let i = 0; i <= 5; i += 1) {
    const v = Boolean((bits >> i) & 1);
    modules[8][i] = v;
    modules[size - 1 - i][8] = v;
  }
  modules[8][7] = Boolean((bits >> 6) & 1);
  modules[size - 7][8] = Boolean((bits >> 6) & 1);
  modules[8][8] = Boolean((bits >> 7) & 1);
  modules[7][8] = Boolean((bits >> 8) & 1);
  modules[8][size - 8] = Boolean((bits >> 7) & 1);
  for (let i = 9; i < 15; i += 1) {
    const v = Boolean((bits >> i) & 1);
    modules[14 - i][8] = v;
    modules[8][size - 15 + i] = v;
  }
}

function penaltyScore(modules: boolean[][], size: number): number {
  let score = 0;
  for (let r = 0; r < size; r += 1) {
    let run = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === modules[r][c - 1]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let run = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === modules[r - 1][c]) {
        run += 1;
      } else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r][c];
      if (modules[r][c + 1] === v && modules[r + 1][c] === v && modules[r + 1][c + 1] === v) {
        score += 3;
      }
    }
  }
  return score;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = chooseSpec(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const interleaved = interleaveCodewords(dataCodewords, spec);

  const bits: boolean[] = [];
  for (const byte of interleaved) {
    for (let i = 7; i >= 0; i -= 1) {
      bits.push(Boolean((byte >> i) & 1));
    }
  }

  const { modules, reserved } = createMatrix(spec.size);

  placeFinder(modules, reserved, 0, 0, spec.size);
  placeFinder(modules, reserved, 0, spec.size - 7, spec.size);
  placeFinder(modules, reserved, spec.size - 7, 0, spec.size);

  // Timing patterns
  for (let i = 8; i < spec.size - 8; i += 1) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    modules[6][i] = i % 2 === 0;
    modules[i][6] = i % 2 === 0;
  }

  // Alignment patterns
  if (spec.alignment.length > 0) {
    for (const r of spec.alignment) {
      for (const c of spec.alignment) {
        if (reserved[r][c]) continue;
        placeAlignment(modules, reserved, r, c);
      }
    }
  }

  // Reserve format info strips + dark module
  for (let i = 0; i < 9; i += 1) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8][spec.size - 1 - i] = true;
    reserved[spec.size - 1 - i][8] = true;
  }
  modules[4 * spec.version + 9][8] = true;
  reserved[4 * spec.version + 9][8] = true;

  // Zigzag placement
  let bitIdx = 0;
  let upward = true;
  for (let col = spec.size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < spec.size; i += 1) {
      const r = upward ? spec.size - 1 - i : i;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        modules[r][c] = bitIdx < bits.length ? bits[bitIdx] : false;
        bitIdx += 1;
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix: boolean[][] = modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row, r) =>
      row.map((val, c) => (reserved[r][c] ? val : val !== maskBit(mask, r, c))),
    );
    applyFormatBits(candidate, spec.size, mask);
    const score = penaltyScore(candidate, spec.size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  void bestMask;
  return bestMatrix;
}

export function buildQrSvg(
  text: string,
  options: { fg?: string; bg?: string; quietZone?: number } = {},
): string {
  const matrix = generateQrMatrix(text);
  const fg = options.fg ?? '#123b33';
  const bg = options.bg ?? '#ffffff';
  const q = options.quietZone ?? 4;
  const size = matrix.length + q * 2;

  let paths = '';
  for (let r = 0; r < matrix.length; r += 1) {
    for (let c = 0; c < matrix.length; c += 1) {
      if (matrix[r][c]) {
        paths += `M${c + q},${r + q}h1v1h-1z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${bg}"/><path d="${paths}" fill="${fg}"/></svg>`;
}
