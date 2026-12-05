import { isDeepStrictEqual as equal } from 'node:util';
import { parseDocument } from 'yaml';

// These sections are consumed by commerce's settings UI. Keep build and routing directives managed.
const sections = new Set([
  'title',
  'description',
  'starter_sample',
  'seo',
  'design',
  'pricing',
  'tax',
  'shipping',
  'reports',
  'storefront',
  'marketing',
  'add_ons',
  'checkout',
  'i18n',
  'email',
]);
const platformKeys = new Set([
  'name',
  'company_name',
  'support_email',
  'updates_email_from',
  'orders_email_from',
  'pledges_email_from',
  'default_creator_name',
  'timezone',
  'logo_path',
  'footer_logo_path',
  'favicon_path',
  'default_social_image_path',
]);
function allowed(keys) {
  return (
    sections.has(keys[0]) ||
    (keys[0] === 'platform' && platformKeys.has(keys[1]))
  );
}
function doc(value) {
  if (Buffer.byteLength(value) > 1024 * 1024)
    throw new Error('Settings file is too large.');
  const d = parseDocument(value, {
    uniqueKeys: true,
    stringKeys: true,
    strict: true,
  });
  if (d.errors.length || d.warnings.length)
    throw new Error('Settings need review.');
  const data = d.toJS({ maxAliasCount: 0 });
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('Settings must be a mapping.');
  return { d, data };
}
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export function mergeSettings(base, owner, target) {
  const original = doc(base).data,
    current = doc(owner),
    next = doc(target);
  const conflicts = [],
    edits = [];
  function visit(a, b, c, keys) {
    if (equal(a, b)) return;
    if (record(a) && record(b) && record(c)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (['__proto__', 'prototype', 'constructor'].includes(k))
          throw new Error('Unsupported settings key.');
        visit(a[k], b[k], c[k], [...keys, k]);
      }
      return;
    }
    if (!allowed(keys) || (!equal(a, c) && !equal(b, c))) {
      conflicts.push(keys.join('.'));
      return;
    }
    edits.push({ keys, value: b });
  }
  visit(original, current.data, next.data, []);
  if (conflicts.length) return { conflicts };
  if (base === target) return { value: owner, conflicts: [] };
  for (const { keys, value } of edits) {
    if (value === undefined) next.d.deleteIn(keys);
    else next.d.setIn(keys, value);
  }
  return { value: next.d.toString(), conflicts: [] };
}
