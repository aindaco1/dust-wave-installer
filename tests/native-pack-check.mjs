import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const temp = await mkdtemp(join(tmpdir(), 'dw-pack-comparison-'));
process.env.DUST_WAVE_INSTALLER_HOME = join(temp,'cache');
const { render } = await import('../src/projects.mjs');
const { nativeStarter, treeSha } = await import('../src/native-starter.mjs');
const { recipeFor } = await import('../src/catalog.mjs');
// Captured by running the public 0.5.2 app's runtime with the fixture settings below.
const shippedBaselines = {
  '550c318b8fe2d3613aeda9736bfa39487877b362': ['15d8607f03e54f03e18fb76bbd98b80f687d28ce', '8a124be690ac8fe3273664ade12d79c52fde3fd3'],
  '4d4a689ed0523169a06daf98a33579098c1ca7ec': ['701aba3fbbe87caa6e1c87f144030953b45d7735', '8fa035a242357f78ddcfea47f0e14c1b694adc52'],
  '77366ab3dc91f0ea99d48e308d74b714aeba684d': ['e9b8036945b27200f58e8269cf79e14ce1cac04e', 'd57c0ee3b6949b83ecc4bd350548ab2aba838220'],
};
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
    for (const prior of recipe.previousReleases || []) {
      const expected = shippedBaselines[prior.source.commit];
      const local = join(temp, product + '-' + prior.version);
      await mkdir(local);
      assert.equal((await render(prior, settings, local)).baseline, expected[0]);
      assert.equal(treeSha((await nativeStarter(settings, { recipe: prior })).files), expected[1]);
    }
    console.log(product + ' verified ' + files.size + ' public files and pins');
  }
} finally {
  await rm(temp,{recursive:true,force:true});
}
