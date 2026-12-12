/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Versions 1–6,
 * Error Correction Level L) and compact Unicode half-block terminal renderer.
 *
 * Covers payloads up to 134 UTF-8 bytes — plenty for LAN dev URLs and room
 * join links without pulling external dependencies into the CLI.
 */

interface QrVersionSpec {
  readonly version: number;
  readonly size: number;
  readonly dataCodewords: number;
  readonly ecPerBlock: number;
  readonly blocks: number;
  readonly maxBytes: number;
}

/** ISO/IEC 18004 Table 9 parameters for Versions 1–6 at Error Correction Level L. */
const VERSION_SPECS: readonly QrVersionSpec[] = [
  {
    version: 1,
    size: 21,
    dataCodewords: 19,
    ecPerBlock: 7,
    blocks: 1,
    maxBytes: 17,
  },
  {
    version: 2,
    size: 25,
    dataCodewords: 34,
    ecPerBlock: 10,
    blocks: 1,
    maxBytes: 32,
  },
  {
    version: 3,
    size: 29,
    dataCodewords: 55,
    ecPerBlock: 15,
    blocks: 1,
    maxBytes: 53,
  },
  {
    version: 4,
    size: 33,
    dataCodewords: 80,
    ecPerBlock: 20,
    blocks: 1,
    maxBytes: 78,
  },
  {
    version: 5,
    size: 37,
    dataCodewords: 108,
    ecPerBlock: 26,
    blocks: 1,
    maxBytes: 106,
  },
  {
    version: 6,
    size: 41,
    dataCodewords: 136,
    ecPerBlock: 18,
    blocks: 2,
    maxBytes: 134,
  },
];

/** Maximum UTF-8 byte length supported by this encoder (Version 6-L, Byte mode). */
export const MAX_QR_BYTES = VERSION_SPECS[VERSION_SPECS.length - 1]!.maxBytes;

/** GF(256) lookup tables for primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d). */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

{
  let value = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if ((value & 0x100) !== 0) {
      value ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

/** Builds the Reed-Solomon generator polynomial of degree `ecCount`. */
function rsGeneratorPoly(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

/** Computes `ecCount` Reed-Solomon error correction bytes for `data`. */
function rsComputeRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1]!;
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

function selectVersion(byteLength: number): QrVersionSpec {
  for (const spec of VERSION_SPECS) {
    if (byteLength <= spec.maxBytes) return spec;
  }
  throw new Error(
    `QR input exceeds maximum capacity of ${MAX_QR_BYTES} bytes (got ${byteLength} bytes)`,
  );
}

/** Encodes UTF-8 bytes into padded Byte-mode data codewords for `spec`. */
function encodeDataCodewords(
  bytes: Uint8Array,
  spec: QrVersionSpec,
): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, width: number): void => {
    for (let shift = width - 1; shift >= 0; shift--) {
      bits.push((value >>> shift) & 1);
    }
  };

  // Byte mode indicator (0100) + 8-bit character count (Versions 1–9).
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i]!, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  // Terminator (up to 4 zero bits).
  const terminatorLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) {
    bits.push(0);
  }
  // Pad to an 8-bit byte boundary.
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.dataCodewords);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) {
      byte = (byte << 1) | bits[i * 8 + bit]!;
    }
    codewords[i] = byte;
  }

  // Fill remaining capacity with alternating ISO pad bytes 0xEC and 0x11.
  let padToggle = true;
  for (let i = byteCount; i < spec.dataCodewords; i++) {
    codewords[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }

  return codewords;
}

/** Splits data into RS blocks, computes EC bytes, and interleaves codewords. */
function buildInterleavedCodewords(
  data: Uint8Array,
  spec: QrVersionSpec,
): Uint8Array {
  const dataPerBlock = spec.dataCodewords / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  for (let b = 0; b < spec.blocks; b++) {
    const start = b * dataPerBlock;
    const block = data.subarray(start, start + dataPerBlock);
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }

  const result = new Uint8Array(
    spec.dataCodewords + spec.blocks * spec.ecPerBlock,
  );
  let offset = 0;
  for (let i = 0; i < dataPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      result[offset++] = dataBlocks[b]![i]!;
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) {
      result[offset++] = ecBlocks[b]![i]!;
    }
  }
  return result;
}

function createGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function cloneGrid(grid: readonly (readonly boolean[])[]): boolean[][] {
  return grid.map((row) => [...row]);
}

function placeFinderPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  topRow: number,
  leftCol: number,
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr++) {
    const r = topRow + dr;
    if (r < 0 || r >= size) continue;
    for (let dc = -1; dc <= 7; dc++) {
      const c = leftCol + dc;
      if (c < 0 || c >= size) continue;
      isFunction[r]![c] = true;
      const inPattern = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const onOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      modules[r]![c] = inPattern && (onOuterBorder || inCenter);
    }
  }
}

function placeAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = centerRow + dr;
      const c = centerCol + dc;
      isFunction[r]![c] = true;
      modules[r]![c] = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
    }
  }
}

function placeFunctionPatterns(
  modules: boolean[][],
  isFunction: boolean[][],
  version: number,
): void {
  const size = modules.length;

  // Three 7x7 finder patterns + 1-module light separators.
  placeFinderPattern(modules, isFunction, 0, 0);
  placeFinderPattern(modules, isFunction, 0, size - 7);
  placeFinderPattern(modules, isFunction, size - 7, 0);

  // Horizontal and vertical timing patterns along row 6 and column 6.
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    isFunction[6]![i] = true;
    modules[6]![i] = dark;
    isFunction[i]![6] = true;
    modules[i]![6] = dark;
  }

  // Alignment pattern for Versions 2–6: single center at (size - 7, size - 7).
  if (version >= 2) {
    placeAlignmentPattern(modules, isFunction, size - 7, size - 7);
  }

  // Fixed dark module at (4 * version + 9, 8) = (size - 8, 8).
  isFunction[size - 8]![8] = true;
  modules[size - 8]![8] = true;

  // Reserve format information strips so data placement skips them.
  for (let i = 0; i <= 8; i++) {
    isFunction[8]![i] = true;
    isFunction[i]![8] = true;
  }
  for (let i = size - 8; i < size; i++) {
    isFunction[8]![i] = true;
  }
  for (let i = size - 7; i < size; i++) {
    isFunction[i]![8] = true;
  }
}

/** Places data and error-correction bits in the ISO zigzag column order. */
function placeDataBits(
  modules: boolean[][],
  isFunction: readonly (readonly boolean[])[],
  codewords: Uint8Array,
): void {
  const size = modules.length;
  const totalBits = codewords.length * 8;
  let bitIndex = 0;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    // Skip column 6 (vertical timing pattern).
    if (rightCol === 6) rightCol = 5;

    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const col = rightCol - dx;
        if (isFunction[row]![col]) continue;
        if (bitIndex < totalBits) {
          const byte = codewords[bitIndex >>> 3]!;
          modules[row]![col] = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex++;
        } else {
          modules[row]![col] = false;
        }
      }
    }
    upward = !upward;
  }
}

/** Computes the 15-bit BCH-encoded, masked format info word for EC Level L and `mask`. */
function computeFormatBits(mask: number): number {
  const data = (0b01 << 3) | (mask & 0b111); // Level L = 01
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit--) {
    if ((rem & (1 << bit)) !== 0) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** Writes both copies of the 15-bit format information string into `modules`. */
function writeFormatBits(modules: boolean[][], mask: number): void {
  const size = modules.length;
  const bits = computeFormatBits(mask);

  // Copy 1 (around top-left finder): bit 0 at (0, 8) ... bit 14 at (8, 0).
  for (let i = 0; i <= 5; i++) {
    modules[i]![8] = ((bits >>> i) & 1) === 1;
  }
  modules[7]![8] = ((bits >>> 6) & 1) === 1;
  modules[8]![8] = ((bits >>> 7) & 1) === 1;
  modules[8]![7] = ((bits >>> 8) & 1) === 1;
  for (let i = 9; i <= 14; i++) {
    modules[8]![14 - i] = ((bits >>> i) & 1) === 1;
  }

  // Copy 2 (top-right and bottom-left): bit 0 at (8, size - 1) ... bit 14 at (size - 1, 8).
  for (let i = 0; i <= 7; i++) {
    modules[8]![size - 1 - i] = ((bits >>> i) & 1) === 1;
  }
  for (let i = 8; i <= 14; i++) {
    modules[size - 15 + i]![8] = ((bits >>> i) & 1) === 1;
  }
}

function shouldMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(
  base: readonly (readonly boolean[])[],
  isFunction: readonly (readonly boolean[])[],
  mask: number,
): boolean[][] {
  const masked = cloneGrid(base);
  const size = masked.length;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunction[r]![c] && shouldMask(mask, r, c)) {
        masked[r]![c] = !masked[r]![c];
      }
    }
  }
  writeFormatBits(masked, mask);
  return masked;
}

function matchesFinderLikePattern(
  read: (index: number) => boolean,
  start: number,
): boolean {
  // 10111010000
  const forward =
    read(start) &&
    !read(start + 1) &&
    read(start + 2) &&
    read(start + 3) &&
    read(start + 4) &&
    !read(start + 5) &&
    read(start + 6) &&
    !read(start + 7) &&
    !read(start + 8) &&
    !read(start + 9) &&
    !read(start + 10);
  if (forward) return true;

  // 00001011101
  return (
    !read(start) &&
    !read(start + 1) &&
    !read(start + 2) &&
    !read(start + 3) &&
    read(start + 4) &&
    !read(start + 5) &&
    read(start + 6) &&
    read(start + 7) &&
    read(start + 8) &&
    !read(start + 9) &&
    read(start + 10)
  );
}

/** Evaluates ISO/IEC 18004 Section 7.8.3 mask penalty rules N1–N4. */
function computePenalty(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in rows and columns.
  const scoreLineRuns = (read: (index: number) => boolean): number => {
    let linePenalty = 0;
    let runColor = read(0);
    let runLength = 1;
    for (let i = 1; i < size; i++) {
      const color = read(i);
      if (color === runColor) {
        runLength++;
      } else {
        if (runLength >= 5) linePenalty += runLength - 2;
        runColor = color;
        runLength = 1;
      }
    }
    if (runLength >= 5) linePenalty += runLength - 2;
    return linePenalty;
  };

  for (let i = 0; i < size; i++) {
    const row = modules[i]!;
    penalty += scoreLineRuns((c) => row[c]!);
    penalty += scoreLineRuns((r) => modules[r]![i]!);
  }

  // Rule 2: 2x2 blocks of the same color.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r]![c]!;
      if (
        modules[r]![c + 1] === color &&
        modules[r + 1]![c] === color &&
        modules[r + 1]![c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns flanked by 4 light modules.
  for (let i = 0; i < size; i++) {
    const row = modules[i]!;
    for (let start = 0; start <= size - 11; start++) {
      if (matchesFinderLikePattern((c) => row[c]!, start)) penalty += 40;
      if (matchesFinderLikePattern((r) => modules[r]![i]!, start)) {
        penalty += 40;
      }
    }
  }

  // Rule 4: Deviation of dark module proportion from 50%.
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r]![c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/**
 * Encodes `text` into a square boolean QR Code matrix (`true` = dark module,
 * `false` = light module) using ISO/IEC 18004 Byte mode at Error Correction
 * Level L (Versions 1–6, up to 134 UTF-8 bytes).
 */
export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const codewords = buildInterleavedCodewords(dataCodewords, spec);

  const base = createGrid(spec.size);
  const isFunction = createGrid(spec.size);
  placeFunctionPatterns(base, isFunction, spec.version);
  placeDataBits(base, isFunction, codewords);

  let bestMatrix = applyMask(base, isFunction, 0);
  let bestPenalty = computePenalty(bestMatrix);

  for (let mask = 1; mask < 8; mask++) {
    const candidate = applyMask(base, isFunction, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMatrix = candidate;
    }
  }

  return bestMatrix;
}

/**
 * Renders `text` as a compact Unicode half-block terminal QR code (`▀`, `▄`,
 * `█`, ` `) surrounded by a light quiet zone so phone cameras scan it reliably
 * on dark terminals without requiring ANSI escape codes.
 */
export function renderTerminalQr(text: string, quietZone = 4): string {
  const matrix = encodeQrMatrix(text);
  const size = matrix.length;
  const margin = Math.max(0, Math.floor(quietZone));
  const paddedSize = size + margin * 2;

  const isDark = (row: number, col: number): boolean => {
    const mr = row - margin;
    const mc = col - margin;
    if (mr < 0 || mr >= size || mc < 0 || mc >= size) return false;
    return matrix[mr]![mc]!;
  };

  const lines: string[] = [];
  for (let r = 0; r < paddedSize; r += 2) {
    let line = "";
    for (let c = 0; c < paddedSize; c++) {
      const topDark = isDark(r, c);
      const bottomDark = r + 1 < paddedSize ? isDark(r + 1, c) : false;
      // Render light modules as foreground blocks and dark modules as spaces,
      // yielding a high-contrast dark-on-light QR code on dark terminals.
      if (!topDark && !bottomDark) {
        line += "█";
      } else if (!topDark && bottomDark) {
        line += "▀";
      } else if (topDark && !bottomDark) {
        line += "▄";
      } else {
        line += " ";
      }
    }
    lines.push(line);
  }

  return lines.join("\n");
}
