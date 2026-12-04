/**
 * Hue band ranges in degrees (HSL hue, 0–360).
 * `wrap: true` means the interval crosses 0° (e.g. red 345–15).
 * `achromatic: true` — hue check is skipped (white / neutral families).
 */
export const HUE_BANDS = {
  red: { hueMin: 345, hueMax: 15, wrap: true },
  orange: { hueMin: 15, hueMax: 45 },
  yellow: { hueMin: 45, hueMax: 70 },
  'yellow-green': { hueMin: 70, hueMax: 95 },
  'foliage-green': { hueMin: 95, hueMax: 155 },
  green: { hueMin: 95, hueMax: 165 },
  'cyan-green': { hueMin: 145, hueMax: 175 },
  cyan: { hueMin: 175, hueMax: 200 },
  'blue-green': { hueMin: 155, hueMax: 195 },
  blue: { hueMin: 200, hueMax: 250 },
  'violet-blue': { hueMin: 245, hueMax: 270 },
  violet: { hueMin: 265, hueMax: 290 },
  magenta: { hueMin: 290, hueMax: 330 },
  pink: { hueMin: 325, hueMax: 350 },
  white: { hueMin: 0, hueMax: 360, achromatic: true },
  neutral: { hueMin: 0, hueMax: 360, achromatic: true },
  'silver-neutral': { hueMin: 0, hueMax: 360, achromatic: true },
  'dark-green': { hueMin: 120, hueMax: 165 },
  'white-green': { hueMin: 75, hueMax: 150, achromatic: true }
};

/**
 * @param {string} bandKey
 * @returns {{ hueMin: number, hueMax: number, wrap?: boolean, achromatic?: boolean }}
 */
export function getHueBand(bandKey) {
  const band = HUE_BANDS[bandKey];
  if (!band) return { hueMin: 0, hueMax: 360 };
  return band;
}

/**
 * @param {number} hueDeg hue in 0–360
 * @param {string} bandKey
 */
export function hueInBand(hueDeg, bandKey) {
  let h = ((hueDeg % 360) + 360) % 360;
  const band = HUE_BANDS[bandKey];
  if (!band) return true;
  if (band.achromatic) return true;

  const { hueMin, hueMax, wrap } = band;
  if (wrap) {
    return h >= hueMin || h <= hueMax;
  }
  return h >= hueMin && h <= hueMax;
}

/**
 * @param {string} hex `#RRGGBB`
 * @returns {number} hue degrees 0–360
 */
export function hexToHue(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return 0;
  const r = parseInt(m[1], 16) / 255;
  const g = parseInt(m[2], 16) / 255;
  const b = parseInt(m[3], 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 1e-6) return 0;

  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;

  return h * 360;
}