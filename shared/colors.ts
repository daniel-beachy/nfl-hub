// Team colors are chosen for jerseys, not charts: black, navy and near-white are common.
// Everything drawn in a team color goes through `readableColor` first.

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const h = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`Bad hex color: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}
const toHex = (rgb: Rgb) => rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two hex colors, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(parseHex(a)), luminance(parseHex(b))].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Minimum contrast for chart lines and large text (WCAG non-text contrast). */
export const MIN_CONTRAST = 3;

function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === rn ? ((gn - bn) / d + 6) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h * 60, s, l];
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Black, white, grey, and navy so dark it reads as black: colors with no usable hue. */
function hasNoHue(rgb: Rgb): boolean {
  const [, s, l] = toHsl(rgb);
  return s < 0.2 || l < 0.06;
}

/**
 * A version of a team's color that is readable on `background`. In order: the primary
 * as it is; for a black or grey primary, the alternate (Pittsburgh is gold, not grey);
 * otherwise the primary made lighter or darker with its hue and saturation kept, so
 * Green Bay stays green and a navy becomes a clear blue, not a washed-out slate.
 * Returns hex without '#'.
 */
export function readableColor(color: string, altColor: string, background: string): string {
  if (contrast(color, background) >= MIN_CONTRAST) return color.toLowerCase();
  const rgb = parseHex(color);
  if (hasNoHue(rgb) && contrast(altColor, background) >= MIN_CONTRAST) return altColor.toLowerCase();
  const [h, s, l] = toHsl(rgb);
  const toward = luminance(parseHex(background)) < 0.5 ? 1 : 0;
  for (let step = 1; step <= 40; step++) {
    const shifted = toHex(fromHsl(h, s, l + (toward - l) * (step / 40)));
    if (contrast(shifted, background) >= MIN_CONTRAST) return shifted;
  }
  return toward === 1 ? "ffffff" : "000000";
}

// ---------------------------------------------------------------- telling two colors apart

/** Björn Ottosson's OKLab, in which equal distances look about equally different. */
function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** How the three kinds of color blindness see a color, at full strength (Machado, Oliveira and Fernandes 2009), on linear RGB. */
const SEEN_AS: Record<"protan" | "deutan" | "tritan", readonly [Rgb, Rgb, Rgb]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

const linear = (hex: string): Rgb => parseHex(hex).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;

/** Distance between two colors for a reader with normal sight, and the smallest among the three kinds of color blindness. Black to white is 1. */
export function colorDistance(a: string, b: string): { normal: number; colorBlind: number } {
  const [x, y] = [linear(a), linear(b)];
  const far = (p: Rgb, q: Rgb) => Math.hypot(...oklab(p).map((v, i) => v - oklab(q)[i]!));
  const seen = (m: readonly [Rgb, Rgb, Rgb], c: Rgb) => m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2]))) as Rgb;
  return { normal: far(x, y), colorBlind: Math.min(...Object.values(SEEN_AS).map((m) => far(seen(m, x), seen(m, y)))) };
}

/** What two teams' colors have to be apart when they stand for the two sides of one game. */
export const MIN_APART = { normal: 0.15, colorBlind: 0.1 } as const;

export function apart(a: string, b: string): boolean {
  const d = colorDistance(a, b);
  return d.normal >= MIN_APART.normal && d.colorBlind >= MIN_APART.colorBlind;
}

/** The same hue lighter and darker, nearest first, as far as it stays readable on `background`. */
export function shades(hex: string, background: string): string[] {
  const [h, s, l] = toHsl(parseHex(hex));
  const out: string[] = [];
  for (let step = 1; step <= 12; step++) for (const to of [l + step * 0.05, l - step * 0.05]) if (to > 0.05 && to < 0.97) out.push(toHex(fromHsl(h, s, to)));
  return out.filter((c) => contrast(c, background) >= MIN_CONTRAST);
}
