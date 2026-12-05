import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { api } from './transport.mjs';

const sampleFile = 'starter-assets/drawing-exercise.txt';
const sampleKey = 'samples/drawing-exercise.txt';

function bucketLocation(connection, settings, state) {
  const account = new URL(connection.base).pathname.split('/').at(-1);
  const name = settings.workerName + '-files';
  if (
    !/^[a-f\d]{32}$/i.test(account) ||
    !/^[a-z\d][a-z\d-]{1,61}[a-z\d]$/.test(name)
  )
    throw new Error(
      'Choose a valid Cloudflare account and a shorter Worker name for the Store downloads bucket.',
    );
  if (state.data.account && state.data.account !== account)
    throw new Error('Choose the original Cloudflare account for this Store.');
  return { account, name, url: connection.base + '/r2/buckets/' + name };
}

function bucketIdentity(response, name) {
  const row = response?.result;
  if (
    response?.success !== true ||
    row?.name !== name ||
    typeof row.creation_date !== 'string' ||
    !Number.isFinite(Date.parse(row.creation_date))
  )
    throw new Error(
      'Cloudflare did not confirm the identity of the Store downloads bucket. Check it in R2 before continuing.',
    );
  return row.creation_date;
}

function checkOwnership(receipt, current, location) {
  if (
    !current ||
    !receipt ||
    receipt.account !== location.account ||
    receipt.name !== location.name ||
    receipt.created !== bucketIdentity(current, location.name)
  )
    throw new Error(
      'The Store downloads bucket has changed or was removed. Check it in Cloudflare before continuing.',
    );
}

export async function prepareSampleBucket(connection, settings, state) {
  if (settings.product !== 'store') return null;
  const location = bucketLocation(connection, settings, state);
  const options = { key: connection.key, allow: [404] };
  const current = await api(location.url, options);
  if (state.data.storeBucket) {
    checkOwnership(state.data.storeBucket, current, location);
    return location.name;
  }
  if (current)
    throw new Error(
      'This downloads bucket already exists and its creation receipt is missing. Choose an unused Worker name or recover the original installation.',
    );
  // A competing create or an unacknowledged response never establishes ownership.
  const created = await api(connection.base + '/r2/buckets', {
    method: 'POST',
    key: connection.key,
    json: { name: location.name },
  });
  const receipt = {
    name: location.name,
    account: location.account,
    created: bucketIdentity(created, location.name),
  };
  state.data.storeBucket = receipt;
  await state.save(state.data);
  checkOwnership(receipt, await api(location.url, options), location);
  return location.name;
}

export async function installSampleDownload(
  connection,
  settings,
  state,
  stage,
) {
  if (settings.product !== 'store') return null;
  const location = bucketLocation(connection, settings, state);
  const options = { key: connection.key };
  checkOwnership(
    state.data.storeBucket,
    await api(location.url, { ...options, allow: [404] }),
    location,
  );
  const links = [
    {
      label: 'Open Store downloads in R2',
      url:
        'https://dash.cloudflare.com/' +
        location.account +
        '/r2/default/buckets/' +
        location.name,
    },
  ];
  if (stage && !(await lstat(join(stage, sampleFile))).isFile())
    throw new Error(
      'The sample download is missing from the prepared Store checkout.',
    );
  let listed;
  try {
    listed = await api(
      location.url +
        '/objects?prefix=' +
        encodeURIComponent(sampleKey) +
        '&per_page=1',
      options,
    );
  } catch {
    // The optional demonstration file can still be installed through R2 if listing is unavailable.
  }
  if (
    listed?.success === true &&
    Array.isArray(listed.result) &&
    listed.result.some((object) => object.key === sampleKey)
  ) {
    state.data.storeBucket.sampleObserved = true;
    await state.save(state.data);
    return { message: 'The Store sample download is present in R2.', links };
  }
  if (state.data.storeBucket.sampleObserved)
    return { message: 'You can manage your Store downloads in R2.', links };

  // The bearer-token upload endpoint has no documented create-only condition.
  links.push({
    label: 'Download the sample file from GitHub',
    url:
      'https://github.com/' +
      encodeURIComponent(settings.owner) +
      '/' +
      encodeURIComponent(settings.repo) +
      '/blob/main/' +
      sampleFile,
  });
  return {
    message:
      'To try the sample digital product, open your R2 bucket and check ' +
      sampleKey +
      '. If it is absent, create the samples folder and upload ' +
      sampleFile +
      ' from your Store checkout there.',
    links,
  };
}
