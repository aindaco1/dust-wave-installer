import assert from 'node:assert/strict';
import test from 'node:test';
import { wranglerScopes } from '../src/native-cloudflare.mjs';

test('browser approval requests capabilities used by the selected product', () => {
  const base = [
    'account:read',
    'user:read',
    'workers:write',
    'workers_routes:write',
    'workers_scripts:write',
    'zone:read',
  ];
  const expected = {
    portfolio: ['d1:write'],
    scheduler: ['challenge-widgets.write'],
    pool: ['workers_kv:write', 'challenge-widgets.write'],
    store: ['workers_kv:write', 'challenge-widgets.write'],
  };
  for (const [product, extra] of Object.entries(expected))
    assert.deepEqual(wranglerScopes(product), [...base, ...extra]);
  assert.deepEqual(wranglerScopes(), [
    ...base,
    'workers_kv:write',
    'd1:write',
    'challenge-widgets.write',
  ]);
});
