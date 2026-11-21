export const CATEGORIES = ['flower', 'grass', 'groundcover', 'shrub', 'fern'];

export const WIND_RESPONSE = ['high', 'medium', 'low', 'rigid'];

const REQUIRED_KEYS = [
  'id',
  'name',
  'category',
  'hueBand',
  'hexPrimary',
  'hexSecondary',
  'scaleM',
  'lodBias',
  'proceduralParts',
  'windResponse',
  'notes'
];

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/**
 * @param {unknown} obj
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateAssetSpec(obj) {
  const errors = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['spec must be a plain object'] };
  }

  for (const key of REQUIRED_KEYS) {
    if (!(key in /** @type {Record<string, unknown>} */ (obj))) {
      errors.push(`missing field: ${key}`);
    }
  }

  const s = /** @type {Record<string, unknown>} */ (obj);

  if (typeof s.id !== 'string' || !s.id.trim()) errors.push('id must be a non-empty string');
  if (typeof s.name !== 'string' || !s.name.trim()) errors.push('name must be a non-empty string');

  if (typeof s.category !== 'string' || !CATEGORIES.includes(s.category)) {
    errors.push(`category must be one of: ${CATEGORIES.join(', ')}`);
  }

  if (typeof s.hueBand !== 'string' || !s.hueBand.trim()) errors.push('hueBand must be a non-empty string');

  for (const hexKey of ['hexPrimary', 'hexSecondary']) {
    if (typeof s[hexKey] !== 'string' || !HEX_RE.test(s[hexKey])) {
      errors.push(`${hexKey} must match #RRGGBB`);
    }
  }

  if (typeof s.scaleM !== 'number' || !Number.isFinite(s.scaleM) || s.scaleM <= 0) {
    errors.push('scaleM must be a positive finite number');
  }

  if (typeof s.lodBias !== 'number' || !Number.isFinite(s.lodBias) || s.lodBias < 0) {
    errors.push('lodBias must be a finite number ≥ 0');
  }

  if (!Array.isArray(s.proceduralParts) || !s.proceduralParts.every((p) => typeof p === 'string')) {
    errors.push('proceduralParts must be an array of strings');
  }

  if (typeof s.windResponse !== 'string' || !WIND_RESPONSE.includes(s.windResponse)) {
    errors.push(`windResponse must be one of: ${WIND_RESPONSE.join(', ')}`);
  }

  if (typeof s.notes !== 'string') errors.push('notes must be a string');

  return { ok: errors.length === 0, errors };
}