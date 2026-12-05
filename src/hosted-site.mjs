import { lstat } from 'node:fs/promises';
import { settingsFor } from './catalog.mjs';
import { githubOwners } from './github-setup.mjs';
import { jsonFile } from './runtime.mjs';
import {
  checkPublishedRepository,
  ghApi,
  hostedSummary,
  install,
  ownerInstallations,
  newPrivateState,
  ownerSettingsFile,
  projectPath,
  publish,
  stateFile,
} from './projects.mjs';

const uuid =
  /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;

async function existsAt(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function validateRetry(input, record, actorId) {
  if (record.actorId !== actorId)
    throw new Error('Sign in to the GitHub account that started this request.');
  if (
    (input.visibility !== undefined &&
      input.visibility !== record.visibility) ||
    (input.onboardingAccountId &&
      input.onboardingAccountId !== record.onboardingAccountId)
  )
    throw new Error(
      'This request already has different setup options. Resume its saved settings.',
    );
  if (
    input.repo !== undefined &&
    ![record.repo, record.preferredRepo].includes(input.repo)
  )
    throw new Error(
      'This request already has a different repository. Resume its saved settings.',
    );
  const expected = settingsFor(record);
  const supplied = settingsFor({ ...expected, ...input, repo: record.repo });
  if (
    Object.keys(expected).some((key) => supplied[key] !== expected[key]) ||
    Object.keys(supplied).some((key) => !(key in expected))
  )
    throw new Error(
      'The settings changed for this request. Resume the saved installation or start a new one.',
    );
  return record;
}

async function chooseDestination(input, profile, github, native) {
  const initial = settingsFor(input);
  const preferred = initial.repo;
  const rootHost = initial.owner.toLowerCase() + '.github.io';
  const root =
    preferred.toLowerCase() === rootHost ||
    (initial.product !== 'scheduler' &&
      new URL(initial.siteUrl).hostname === rootHost);
  const options = root
    ? ['']
    : ['', '-2', '-3', '-' + input.requestId.replaceAll('-', '')];
  for (const suffix of options) {
    const name = preferred.slice(0, 99 - suffix.length) + suffix;
    const settings = { ...initial, repo: name };
    const privateState = await stateFile(settings);
    const ownerFile = ownerSettingsFile(settings);
    const existing = await jsonFile(ownerFile, null);
    if (existing?.hosted && existing.requestId === input.requestId)
      return validateRetry(input, existing, profile.actorId);
    if (existing) continue;
    const paths = [
      projectPath(settings),
      privateState,
      await stateFile(settings, '.providers'),
    ];
    if ((await Promise.all(paths.map(existsAt))).some(Boolean)) continue;
    try {
      await github('repos/' + settings.owner + '/' + name);
      continue;
    } catch (error) {
      if (error.http !== 404) throw error;
    }
    const record = {
      ...settings,
      hosted: true,
      ...(native && { native: true }),
      requestId: input.requestId,
      actorId: profile.actorId,
      preferredRepo: preferred,
      visibility: input.visibility ?? 'private',
      ...(input.onboardingAccountId
        ? { onboardingAccountId: input.onboardingAccountId }
        : {}),
    };
    const saved = await newPrivateState(ownerFile, record);
    if (saved.hosted && saved.requestId === record.requestId)
      return validateRetry(input, saved, profile.actorId);
  }
  throw new Error(
    root
      ? 'The root GitHub Pages repository already exists. Choose a custom domain for this new site.'
      : 'GitHub has no available repository for this request. Choose another preferred repository name.',
  );
}

export async function createHostedSite(
  input,
  conn,
  { github = ghApi, command, getRemote, build, nativePublish } = {},
) {
  if (typeof input.requestId !== 'string' || !uuid.test(input.requestId))
    throw new Error(
      'Start a new site request or resume one from your installations.',
    );
  const requestId = input.requestId.toLowerCase();
  const [profile, records] = await Promise.all([
    githubOwners(github, { includeEmail: false }),
    ownerInstallations(),
  ]);
  if (!profile.actorId)
    throw new Error('GitHub did not confirm the signed-in user’s identity.');
  const saved = records.find(
    (record) => record.hosted && record.requestId === requestId,
  );
  const owner = (saved?.owner || input.owner || '').toLowerCase();
  if (!profile.owners.some((entry) => entry.login.toLowerCase() === owner))
    throw new Error(
      'Choose your GitHub account or an organization where you can create repositories.',
    );
  if (
    input.visibility !== undefined &&
    !['private', 'public'].includes(input.visibility)
  )
    throw new Error('Choose a private or public repository.');
  let session;
  if (input.onboardingAccountId && !saved) {
    if (!/^[a-f\d]{32}$/i.test(input.onboardingAccountId))
      throw new Error('Choose the verified Cloudflare account again.');
    session = conn.selectSetupAccount(input.onboardingAccountId);
  }
  const record = saved
    ? validateRetry(input, saved, profile.actorId)
    : await chooseDestination({ ...input, requestId }, profile, github, Boolean(nativePublish));
  const settings = settingsFor(record);
  if (session) conn.linkSetupAccount(settings, session);
  if (Boolean(record.native) !== Boolean(nativePublish)) throw Error('Resume this installation with its original installer.');
  if (nativePublish) return nativePublish(record, profile);
  const prior = await hostedSummary(record);
  if (prior.published) {
    const readiness = await checkPublishedRepository(settings, github);
    return { ...prior, ...readiness };
  }

  await install(settings, {
    onboardingAccountId: record.onboardingAccountId,
    build,
  });
  const publication = await publish(
    { ...settings, visibility: record.visibility },
    { github, command, getRemote, dashboard: true },
  );
  return {
    ...(await hostedSummary(record)),
    message: publication.message,
    links: publication.links,
  };
}
