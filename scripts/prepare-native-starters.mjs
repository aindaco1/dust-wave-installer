import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const temp = await mkdtemp(join(tmpdir(), 'dust-wave-native-build-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(temp, 'cache');
const { render, tree, receiptPath } = await import('../src/projects.mjs');
const { recipeFor } = await import('../src/catalog.mjs');
const { nativeWorkflow } = await import('../src/native-deploy.mjs');
const output = new URL('../native-starters/', import.meta.url);
try {
  await mkdir(output, { recursive: true });
  for (const product of ['scheduler', 'store', 'pool', 'portfolio']) {
    const recipe = await recipeFor(product);
    const dir = join(temp, product);
    await mkdir(dir);
    const siteUrl = 'https://site.example.org';
    await render(recipe, {
      product, name: 'Sample Studio', owner: 'sample-owner', repo: 'sample-site',
      workerName: 'sample-site', siteUrl, workerUrl: product === 'scheduler' ? siteUrl : 'https://api.example.org',
      adminEmail: 'build@example.invalid', timezone: 'UTC',
    }, dir);
    const entries = [];
    for (const [path, item] of await tree(dir)) {
      if (path === receiptPath) continue;
      if (item.mode === '160000') entries.push({ path, ...item });
      else if (['100644', '100755'].includes(item.mode)) {
        entries.push({ path, mode: item.mode, data: (await readFile(join(dir, path))).toString('base64') });
      } else throw Error('Unsupported starter file mode: ' + path);
    }
    const workflow = await nativeWorkflow(product);
    const bytes = gzipSync(JSON.stringify({ workflow, source: recipe.source.commit, version: recipe.version, entries }), { level: 9 });
    const file = new URL(product + '.json.gz', output);
    const staged = new URL(product + '.' + process.pid + '.tmp', output);
    await writeFile(staged, bytes);
    await rename(staged, file);
    for (const prior of recipe.previousReleases || []) {
      const name = product + '-' + prior.source.commit + '.json.gz';
      const archived = await readFile(new URL('../recipes/' + product + '/releases/' + name, import.meta.url));
      if (createHash('sha256').update(archived).digest('hex') !== prior.nativePackSha256)
        throw Error('The archived native starter does not match the pinned release: ' + name);
      await writeFile(new URL(name, output), archived);
    }
    console.log(product + ': ' + entries.length + ' starter files from ' + recipe.source.commit);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
