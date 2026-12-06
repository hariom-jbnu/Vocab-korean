import type { Branding } from './types';

/** Creator branding with the deck's own branding on top: a filled deck field wins. */
export function mergeBranding(creator: Branding, deck: Branding): Branding {
  return { ...creator, ...Object.fromEntries(Object.entries(deck).filter(([, v]) => v)) };
}

/** WCAG relative luminance of a #rrggbb color. */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text color for a teacher's brand color: white, or near-black when white would be hard to read. */
export function textOn(brand: string): '#ffffff' | '#0f172a' {
  if (!/^#[0-9a-f]{6}$/i.test(brand)) return '#ffffff';
  return contrast(brand, '#ffffff') >= 4.5 || contrast(brand, '#ffffff') >= contrast(brand, '#0f172a') ? '#ffffff' : '#0f172a';
}
