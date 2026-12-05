import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp = await mkdtemp(join(tmpdir(), 'dw-pack-comparison-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(temp,'cache');
const { render } = await import('../src/projects.mjs');
const { nativeStarter, treeSha } = await import('../src/native-starter.mjs');
const { recipeFor } = await import('../src/catalog.mjs');
try {
  for (const product of ['scheduler','store','pool','portfolio']) {
    const settings = { product, owner:'fixture-studio', repo:'second-site', workerName:'second-site',
      name:'Second Studio', timezone:'America/Denver', adminEmail:'qa-private@example.invalid',
      siteUrl:'https://second.example.org',workerUrl:product==='scheduler'?'https://second.example.org':'https://api.second.example.org' };
    const folder = join(temp,product);
    await mkdir(folder);
    const baseline = await render(await recipeFor(product),settings,folder);
    const legacy = await nativeStarter(settings,{legacy:true});
    assert.equal(treeSha(legacy.files),baseline.baseline, product + ' must reproduce the legacy Git tree');
    const { files, recipe } = await nativeStarter(settings);
    assert.equal(files.size,legacy.files.size + 2);
    for(const [path, file] of legacy.files) assert.equal(files.get(path).sha, file.sha);
    assert.ok(files.has('.dust-wave/runner.mjs') && files.has('.github/workflows/dust-wave-setup.yml'));
    for(const [path, link] of Object.entries(recipe.gitlinks)) assert.deepEqual(files.get(path),{mode:'160000',sha:link.commit});
    for(const [path, file] of files) if(file.bytes) assert.ok(!file.bytes.includes(settings.adminEmail),product + ': ' + path);
    console.log(product + ' verified ' + files.size + ' public files and pins');
  }
} finally {
  await rm(temp,{recursive:true,force:true});
}
