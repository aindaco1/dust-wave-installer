import { ghSecret } from './runtime.mjs';

const setupFile = '.github/workflows/dust-wave-setup.yml';
const secretNames = ['DUST_WAVE_CLOUDFLARE_TOKEN', 'DUST_WAVE_SETUP'];
const ruleTypes = ['creation', 'update', 'deletion'];

export async function optional(call) {
  try { return await call(); } catch (error) { if (error.http !== 404) throw error; return null; }
}

export function setupActions(settings, job, client, save, setSecret = ghSecret) {
  const slug = settings.owner + '/' + settings.repo;
  const base = 'repos/' + slug;
  const tag = job.tag;
  const ref = 'refs/tags/' + tag;
  const tagPath = base + '/git/ref/tags/' + tag;
  const env = base + '/environments/' + tag;
  const workflow = base + '/actions/workflows/dust-wave-setup.yml';
  const get = path => optional(() => client(path));
  const remove = path => optional(() => client(path, 'DELETE'));

  async function verifyRepository() {
    const repo = await client(base);
    if (repo.id !== job.repoId || repo.full_name?.toLowerCase() !== slug.toLowerCase() ||
        repo.private !== false || repo.permissions?.admin !== true)
      throw Error('The public repository identity or your administrator access changed. Check GitHub before continuing.');
  }
  function pinnedRule(rule) {
    const refs = rule?.conditions?.ref_name;
    return rule?.id === job.ruleId && rule.name === tag && rule.target === 'tag' && rule.enforcement === 'active' &&
      refs?.include?.length === 1 && refs.include[0] === ref && refs.exclude?.length === 0 &&
      Array.isArray(rule.rules) && ruleTypes.every(type => rule.rules.some(r => r.type === type)) &&
      Array.isArray(rule.bypass_actors) && rule.bypass_actors.length === 0;
  }
  function mismatchedRun(message) {
    return Object.assign(Error(message), { runMismatch: true });
  }
  async function verifyProtection() {
    const rule = await client(base + '/rulesets/' + job.ruleId);
    const locked = await client(tagPath);
    const environment = await client(env);
    const policy = await client(env + '/deployment-branch-policies');
    if (!pinnedRule(rule) || locked.ref !== ref || locked.object?.type !== 'commit' || locked.object.sha !== job.head ||
        environment.id !== job.envId || environment.deployment_branch_policy?.custom_branch_policies !== true ||
        environment.deployment_branch_policy?.protected_branches !== false || policy.total_count !== 1 ||
        policy.branch_policies?.[0]?.name !== tag || policy.branch_policies[0].type !== 'tag')
      throw Error('GitHub did not confirm an environment restricted to this exact setup tag. Check repository rules and environment permissions.');
  }
  return {
    verifyRepository,
    async stage(plan, account) {
      await verifyRepository();
      if (await get(tagPath) || await get(env)) throw Error('This setup tag or environment is already in use.');
      await client(base + '/git/refs', 'POST', { ref, sha: job.head });
      job.createdTag = true;
      await save();
      const rule = await client(base + '/rulesets', 'POST', {
        name: tag, target: 'tag', enforcement: 'active', bypass_actors: [],
        conditions: { ref_name: { include: [ref], exclude: [] } }, rules: ruleTypes.map(type => ({ type })),
      });
      if (!Number.isSafeInteger(rule.id)) throw Error('GitHub did not confirm the setup tag protection.');
      job.ruleId = rule.id;
      await save();
      const environment = await client(env, 'PUT', {
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
      });
      if (!Number.isSafeInteger(environment.id)) throw Error('GitHub did not confirm the temporary environment.');
      job.envId = environment.id;
      await save();
      await client(env + '/deployment-branch-policies', 'POST', { name: tag, type: 'tag' });
      await verifyProtection();
      const setup = JSON.stringify({
        account, head: job.head, tag, previous: job.previous || null,
        bucket: plan.bucket, database: plan.settings.databaseId, secrets: await plan.materializeSecrets(),
      });
      if (Buffer.byteLength(setup) > 48 * 1024) throw Error('The Worker settings exceed the GitHub environment secret size limit.');
      await setSecret(slug, secretNames[0], plan.c.key, tag);
      await setSecret(slug, secretNames[1], setup, tag);
      await verifyProtection();
    },
    async dispatch() {
      const run = await client(workflow + '/dispatches', 'POST', {
        ref: tag, inputs: { revision: job.head }, return_run_details: true,
      });
      if (Number.isSafeInteger(run?.workflow_run_id)) {
        job.runId = run.workflow_run_id;
        await save();
      }
    },
    async run() {
      function matches(run) {
        const [location, revision] = String(run.path).split('@');
        const pathMatches = location === setupFile || location.toLowerCase() === (slug + '/' + setupFile).toLowerCase();
        const refMatches = !revision || [tag, ref, job.head, 'main', 'refs/heads/main'].includes(revision);
        return run.head_sha === job.head && pathMatches && refMatches && run.event === 'workflow_dispatch' &&
          run.display_title === 'Install Worker ' + tag && run.head_repository?.id === job.repoId &&
          run.run_attempt === 1 && Number.isSafeInteger(run.id);
      }
      if (job.runId) {
        const run = await client(base + '/actions/runs/' + job.runId);
        if (run.id !== job.runId || !matches(run)) throw mismatchedRun('The GitHub run does not match the recorded installation. Check Actions.');
        return run;
      }
      const list = await client(workflow + '/runs?event=workflow_dispatch&head_sha=' + job.head + '&per_page=100');
      const rows = list.workflow_runs.filter(matches);
      if (rows.length > 1) throw mismatchedRun('Several runs used this installation tag. Check Actions before continuing.');
      if (rows.length === 1) { job.runId = rows[0].id; await save(); }
      return rows[0];
    },
    async clean() {
      if (job.cleaned) return;
      await verifyRepository();
      if (job.envId) {
        const current = await get(env);
        if (current) {
          if (current.id !== job.envId) throw Error('The temporary GitHub environment was replaced. Review its secrets in GitHub.');
          for (const name of secretNames) await remove(env + '/secrets/' + name);
          await remove(env);
        }
      }
      if (job.ruleId) {
        const path = base + '/rulesets/' + job.ruleId;
        const current = await get(path);
        if (current && !pinnedRule(current)) throw Error('The setup tag rule changed. Review the rule in GitHub.');
        if (current) await remove(path);
      }
      if (job.createdTag) {
        const current = await get(tagPath);
        if (current?.ref === ref && current.object?.type === 'commit' && current.object.sha === job.head)
          await remove(base + '/git/refs/tags/' + tag);
      }
      job.cleaned = true;
      await save();
    },
  };
}
