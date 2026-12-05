import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  prepareSampleBucket,
  installSampleDownload,
} from '../src/store-sample.mjs';

const account = 'a'.repeat(32);
const connection = {
  base: 'https://api.cloudflare.com/client/v4/accounts/' + account,
  key: 'test',
};
const settings = {
  product: 'store',
  workerName: 'studio-store',
  owner: 'studio',
  repo: 'shop',
};
const bucket = {
  name: 'studio-store-files',
  creation_date: '2026-08-01T00:00:00.000Z',
};
const receipt = { account, name: bucket.name, created: bucket.creation_date };
const state = (data) => ({ data, save: async () => {} });

function cloudflare(t, replies) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([options.method, new URL(url).pathname, new URL(url).search]);
    assert.equal(options.headers.Authorization, 'Bearer test');
    assert.ok(replies.length, 'unexpected Cloudflare request');
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    if (typeof reply === 'number') return Response.json({}, { status: reply });
    return Response.json({ success: true, result: reply });
  });
  return calls;
}

test('records a newly created bucket and verifies its creation time on readback and retry', async (t) => {
  const calls = cloudflare(t, [404, bucket, bucket, bucket]);
  const owner = state({});
  assert.equal(
    await prepareSampleBucket(connection, settings, owner),
    bucket.name,
  );
  assert.deepEqual(owner.data.storeBucket, receipt);
  assert.equal(
    await prepareSampleBucket(connection, settings, owner),
    bucket.name,
  );
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['GET', 'POST', 'GET', 'GET'],
  );
});

test('protects unrelated buckets, owner deletions and replacements', async (t) => {
  const calls = cloudflare(t, [
    bucket,
    404,
    { ...bucket, creation_date: '2026-08-02T00:00:00Z' },
  ]);
  await assert.rejects(
    prepareSampleBucket(connection, settings, state({})),
    /already exists/,
  );
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      prepareSampleBucket(
        connection,
        settings,
        state({ storeBucket: receipt }),
      ),
      /changed or was removed/,
    );
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['GET', 'GET', 'GET'],
  );
});

test('an unacknowledged creation cannot adopt another bucket on retry', async (t) => {
  const calls = cloudflare(t, [404, new Error('lost response'), bucket]);
  const owner = state({});
  await assert.rejects(
    prepareSampleBucket(connection, settings, owner),
    /lost response/,
  );
  assert.equal(owner.data.storeBucket, undefined);
  await assert.rejects(
    prepareSampleBucket(connection, settings, owner),
    /already exists/,
  );
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['GET', 'POST', 'GET'],
  );
});

test('guides initial sample upload and preserves existing or later removed objects', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dw-store-sample-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'starter-assets'));
  await writeFile(join(dir, 'starter-assets/drawing-exercise.txt'), 'Example');
  const key = 'samples/drawing-exercise.txt';
  const calls = cloudflare(t, [bucket, [], bucket, [{ key }], bucket, []]);
  const owner = state({ storeBucket: { ...receipt } });
  const handoff = await installSampleDownload(connection, settings, owner, dir);
  assert.match(handoff.message, /If it is absent/);
  assert.ok(
    handoff.links.some((link) =>
      link.url.endsWith('/blob/main/starter-assets/drawing-exercise.txt'),
    ),
  );
  assert.match(
    (await installSampleDownload(connection, settings, owner, dir)).message,
    /present/,
  );
  assert.equal(owner.data.storeBucket.sampleObserved, true);
  assert.doesNotMatch(
    (await installSampleDownload(connection, settings, owner, dir)).message,
    /upload/i,
  );
  assert.ok(calls.every((c) => c[0] === 'GET'));
  assert.ok(calls[1][2].includes(encodeURIComponent(key)));
});
