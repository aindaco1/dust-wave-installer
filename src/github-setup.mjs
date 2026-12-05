import { destination } from './catalog.mjs';
import { run } from './runtime.mjs';
import { toolkitNpm } from './cloudflare-login.mjs';
import { ghApi } from './projects.mjs';

const ownersQuery = `query($endCursor: String) {
  viewer {
    id
    login
    organizations(first: 100, after: $endCursor) {
      nodes { login viewerCanCreateRepositories }
      pageInfo { endCursor hasNextPage }
    }
  }
}`;

export async function githubOwners(
  github = ghApi,
  { includeEmail = true } = {},
) {
  let pages;
  try {
    pages = await github(
      'graphql',
      '--paginate',
      '--slurp',
      '-f',
      'query=' + ownersQuery,
    );
  } catch (error) {
    if (error.kind === 'spawn')
      throw new Error(
        'Install GitHub CLI, reopen the installer and choose Sign in to GitHub.',
      );
    throw new Error(
      'Sign in to GitHub and check your connection. Organization access may need approval in GitHub.',
    );
  }
  const login = pages[0]?.data?.viewer?.login;
  if (!login)
    throw new Error('Sign in to GitHub and check your account again.');
  const logins = new Set([login]);
  for (const page of pages)
    for (const org of page.data.viewer.organizations.nodes) {
      if (org.viewerCanCreateRepositories) logins.add(org.login);
    }
  let email;
  if (includeEmail) {
    try {
      const addresses = await github(
        'user/emails?per_page=100',
        '--paginate',
        '--slurp',
      );
      email = addresses
        .flat()
        .find((row) => row.primary === true && row.verified === true)?.email;
    } catch {
      // The Codespace or OAuth token may have repository access without email access.
    }
  }
  return {
    login,
    actorId: pages[0].data.viewer.id,
    owners: [...logins].map((login) => ({ login })),
    ...(typeof email === 'string' && /^[^\s<>@]+@[^\s<>@]+$/.test(email)
      ? { email }
      : {}),
  };
}

export async function githubRepoCheck(input, github = ghApi) {
  const { owner, repo } = destination(input);
  const { owners } = await githubOwners(github, { includeEmail: false });
  if (!owners.some((o) => o.login.toLowerCase() === owner.toLowerCase()))
    return {
      available: false,
      message:
        'Choose your personal account or an organization where you can create a repository.',
    };
  async function exists(name) {
    try {
      await github('repos/' + owner + '/' + name);
      return true;
    } catch (error) {
      if (error.http === 404) return false;
      throw error;
    }
  }
  if (!(await exists(repo)))
    return {
      available: true,
      message:
        'No repository with that name is visible in this account. GitHub will confirm the name when you publish.',
    };
  if (repo.toLowerCase() === owner.toLowerCase() + '.github.io')
    return {
      available: false,
      message:
        'The root GitHub Pages repository already exists. Choose a custom site domain and a new repository name.',
    };
  const base = repo.slice(0, 96);
  for (const suffix of ['-2', '-3']) {
    const suggestion = base + suffix;
    if (!(await exists(suggestion)))
      return {
        available: false,
        suggestion,
        message:
          'That repository already exists. GitHub shows ' +
          suggestion +
          ' as an available alternative.',
      };
  }
  return {
    available: false,
    message:
      'That GitHub repository already exists. Choose a new name for this installation.',
  };
}

export async function localTools(product, command = run, npm = toolkitNpm) {
  const check = (name, args) => () => command(name, args, { timeout: 10000 });
  const apps = [
    {
      name: 'Git',
      url: 'https://git-scm.com/downloads',
      check: check('git', ['--version']),
    },
    {
      name: 'GitHub CLI',
      url: 'https://cli.github.com/',
      check: check('gh', ['--version']),
    },
    {
      name: 'Node.js with npm',
      url: 'https://nodejs.org/en/download',
      check: () => npm(process.cwd(), ['--version']),
    },
  ];
  if (['scheduler', 'pool', 'store'].includes(product))
    apps.push({
      name: 'Ruby',
      url: 'https://www.ruby-lang.org/en/documentation/installation/',
      check: check('ruby', ['--version']),
    });
  if (product === 'scheduler')
    apps.push({
      name: 'Bundler',
      url: 'https://bundler.io/',
      check: check('ruby', ['-S', 'bundle', '--version']),
    });
  const results = await Promise.allSettled(apps.map((app) => app.check()));
  const missing = apps.filter((_, i) => results[i].status === 'rejected');
  return {
    message: missing.length
      ? 'Install or repair ' +
        new Intl.ListFormat('en').format(missing.map((a) => a.name)) +
        ', reopen the launcher and check again.'
      : new Intl.ListFormat('en').format(apps.map((a) => a.name)) +
        ' are available on this computer.',
    links: missing.map((a) => ({ label: 'Get ' + a.name, url: a.url })),
  };
}
