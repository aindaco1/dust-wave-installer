import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const code = readFileSync(new URL('Review.js', import.meta.url), 'utf8');

function review(mode, selectors, { port = 4200, hidden, now = 1 } = {}) {
  const section = { open: false };
  let focused;
  const document = {
    querySelector(selector) {
      if (!selectors.includes(selector)) return null;
      return {
        closest: parent => parent === '[hidden]' ? hidden : parent === 'details.provider' ? section : null,
        focus() { document.activeElement = this; },
        scrollIntoView() { focused = selector; },
      };
    },
  };
  const result = runInNewContext(code.replace('__PORT__', 4200).replace('__MODE__', mode).replace('__UNTIL__', 10),
    { document, location: { origin: 'http://127.0.0.1:' + port, pathname: '/' }, Date: { now: () => now } });
  return [result, focused, section.open];
}
const error = '.result.error', followUp = 'details.provider .last-action.follow-up', receipt = 'p.receipt[role="status"]';
test('report existing failures first, never click or submit', () => {
  assert.deepEqual(review(1, [followUp, error]), [true, error, true]);
  assert.deepEqual(review(1, [followUp]), [true, followUp, true]);
  assert.deepEqual(review(2, [receipt, error]), [true, receipt, true]);
});
test('unrelated pages, stale requests, hidden steps and modal dialogs are ignored', () => {
  for (const result of [review(1, []), review(1, [error], { hidden: true }),
    review(2, [receipt], { port: 4201 }), review(1, [error], { now: 10 }),
    review(1, [error, 'dialog[open]'])]) assert.deepEqual(result, [false, undefined, false]);
});
