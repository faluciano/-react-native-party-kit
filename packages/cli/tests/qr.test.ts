import { describe, expect, test } from "bun:test";
import { encodeQrMatrix, MAX_QR_BYTES, renderTerminalQr } from "../src/qr";

function expectFinderPattern(
  matrix: boolean[][],
  topRow: number,
  leftCol: number,
): void {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const onOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      expect(matrix[topRow + dr]![leftCol + dc]).toBe(
        onOuterBorder || inCenter,
      );
    }
  }
}

function readFormatCopy1(matrix: boolean[][]): number {
  let bits = 0;
  for (let i = 0; i <= 5; i++) {
    if (matrix[i]![8]) bits |= 1 << i;
  }
  if (matrix[7]![8]) bits |= 1 << 6;
  if (matrix[8]![8]) bits |= 1 << 7;
  if (matrix[8]![7]) bits |= 1 << 8;
  for (let i = 9; i <= 14; i++) {
    if (matrix[8]![14 - i]) bits |= 1 << i;
  }
  return bits;
}

function readFormatCopy2(matrix: boolean[][]): number {
  const size = matrix.length;
  let bits = 0;
  for (let i = 0; i <= 7; i++) {
    if (matrix[8]![size - 1 - i]) bits |= 1 << i;
  }
  for (let i = 8; i <= 14; i++) {
    if (matrix[size - 15 + i]![8]) bits |= 1 << i;
  }
  return bits;
}

describe("encodeQrMatrix", () => {
  test.each([
    { version: 1, byteLen: 0, expectedSize: 21 },
    { version: 1, byteLen: 17, expectedSize: 21 },
    { version: 2, byteLen: 18, expectedSize: 25 },
    { version: 2, byteLen: 32, expectedSize: 25 },
    { version: 3, byteLen: 33, expectedSize: 29 },
    { version: 3, byteLen: 53, expectedSize: 29 },
    { version: 4, byteLen: 54, expectedSize: 33 },
    { version: 4, byteLen: 78, expectedSize: 33 },
    { version: 5, byteLen: 79, expectedSize: 37 },
    { version: 5, byteLen: 106, expectedSize: 37 },
    { version: 6, byteLen: 107, expectedSize: 41 },
    { version: 6, byteLen: MAX_QR_BYTES, expectedSize: 41 },
  ])(
    "produces a $expectedSize x $expectedSize square matrix for version $version ($byteLen bytes)",
    ({ byteLen, expectedSize }) => {
      const matrix = encodeQrMatrix("a".repeat(byteLen));
      expect(matrix.length).toBe(expectedSize);
      for (const row of matrix) {
        expect(row.length).toBe(expectedSize);
      }
    },
  );

  test("places finder patterns, separators, timing patterns, dark module, and alignment pattern", () => {
    const url = "http://192.168.1.42:5173/";
    const matrix = encodeQrMatrix(url);
    const size = matrix.length;
    expect(size).toBe(25); // 25 bytes -> Version 2

    // Three 7x7 finder patterns.
    expectFinderPattern(matrix, 0, 0);
    expectFinderPattern(matrix, 0, size - 7);
    expectFinderPattern(matrix, size - 7, 0);

    // 1-module light separators around the finders.
    for (let i = 0; i < 8; i++) {
      expect(matrix[7]![i]).toBe(false);
      expect(matrix[i]![7]).toBe(false);
      expect(matrix[7]![size - 8 + i]).toBe(false);
      expect(matrix[i]![size - 8]).toBe(false);
      expect(matrix[size - 8]![i]).toBe(false);
      expect(matrix[size - 8 + i]![7]).toBe(false);
    }

    // Horizontal and vertical timing patterns.
    for (let i = 8; i < size - 8; i++) {
      expect(matrix[6]![i]).toBe(i % 2 === 0);
      expect(matrix[i]![6]).toBe(i % 2 === 0);
    }

    // Fixed dark module at (size - 8, 8).
    expect(matrix[size - 8]![8]).toBe(true);

    // Version 2 alignment pattern centered at (size - 7, size - 7).
    const center = size - 7;
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        expect(matrix[center + dr]![center + dc]).toBe(
          Math.max(Math.abs(dr), Math.abs(dc)) !== 1,
        );
      }
    }
  });

  test("writes valid matching BCH format info bits for EC Level L", () => {
    for (const sample of [
      "HI",
      "http://192.168.1.42:5173/",
      "x".repeat(MAX_QR_BYTES),
    ]) {
      const matrix = encodeQrMatrix(sample);
      const copy1 = readFormatCopy1(matrix);
      const copy2 = readFormatCopy2(matrix);
      expect(copy1).toBe(copy2);

      const unmasked = copy1 ^ 0x5412;
      // Top 2 bits encode Error Correction Level L (01).
      expect(unmasked >>> 13).toBe(0b01);

      // Valid BCH(15, 5) codeword divides evenly by 0x537.
      let rem = unmasked;
      for (let bit = 14; bit >= 10; bit--) {
        if ((rem & (1 << bit)) !== 0) {
          rem ^= 0x537 << (bit - 10);
        }
      }
      expect(rem).toBe(0);
    }
  });

  test("throws when UTF-8 input exceeds Version 6-L capacity", () => {
    expect(() => encodeQrMatrix("a".repeat(MAX_QR_BYTES + 1))).toThrow(
      /exceeds maximum capacity/,
    );
    // Multi-byte UTF-8 characters count by encoded byte length, not UTF-16 length.
    // 68 two-byte characters = 136 UTF-8 bytes > 134.
    expect(() => encodeQrMatrix("é".repeat(68))).toThrow(
      /exceeds maximum capacity/,
    );
  });
});

describe("renderTerminalQr", () => {
  test("renders compact half-block characters with a solid quiet zone", () => {
    const url = "http://192.168.1.42:5173/";
    const matrix = encodeQrMatrix(url);
    const rendered = renderTerminalQr(url);
    const lines = rendered.split("\n");

    const quietZone = 4;
    const expectedWidth = matrix.length + quietZone * 2;
    const expectedHeight = Math.ceil(expectedWidth / 2);

    expect(lines.length).toBe(expectedHeight);
    for (const line of lines) {
      expect(line.length).toBe(expectedWidth);
      // Only half-block glyphs and spaces — no ANSI escape sequences.
      expect(/^[█▀▄ ]+$/.test(line)).toBe(true);
      // Left and right quiet zone borders are solid light blocks.
      expect(line.startsWith("█".repeat(quietZone))).toBe(true);
      expect(line.endsWith("█".repeat(quietZone))).toBe(true);
    }

    // Top and bottom quiet zone rows are solid light blocks.
    expect(lines[0]).toBe("█".repeat(expectedWidth));
    expect(lines[1]).toBe("█".repeat(expectedWidth));
    expect(lines[lines.length - 1]).toBe("█".repeat(expectedWidth));

    // Real QR payload uses all four half-block states.
    expect(rendered).toContain("█");
    expect(rendered).toContain("▀");
    expect(rendered).toContain("▄");
    expect(rendered).toContain(" ");
  });

  test("supports custom quietZone sizes", () => {
    const rendered = renderTerminalQr("HI", 2);
    const lines = rendered.split("\n");
    const expectedWidth = 21 + 4;
    expect(lines.length).toBe(Math.ceil(expectedWidth / 2));
    expect(lines[0]).toBe("█".repeat(expectedWidth));
  });
});
