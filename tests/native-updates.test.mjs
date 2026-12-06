import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeUpdate } from '../src/native-updates.mjs';
import { blobSha, treeSha } from '../src/native-starter.mjs';
import { receiptPath } from '../src/projects.mjs';

test('the remote update keeps changed content and deleted samples, and pauses for custom code', async () => {
  const file = text => { const bytes = Buffer.from(text); return { bytes, mode: '100644', sha: blobSha(bytes) }; };
  const before = new Map([['worker.js',file('worker v1')],['content/a',file('sample')],['content/b',file('delete me')]]);
  const after = new Map([['worker.js',file('worker v2')],['content/a',file('new sample')],['content/b',file('new b')]]);
  const contents = path => path.startsWith('content/');
  const old = { id:'scheduler',name:'Scheduler',version:'1.0.0',source:{commit:'1'.repeat(40)},content:contents };
  const current = {...old, version:'1.1.0',source:{commit:'2'.repeat(40)},previousReleases:[old]};
  const settings = {owner:'test-owner',repo:'sample',product:'scheduler',name:'Owner Studio',workerName:'sample',
    siteUrl:'https://sample.example.org',workerUrl:'https://sample.example.org',timezone:'UTC'};
  const receipt = file(JSON.stringify({format:1,native:true,product:'scheduler',version:old.version,source:old.source.commit,baseline:treeSha(before),settings}));
  const live = new Map([['worker.js',before.get('worker.js')],['content/a',file('owner writing')],[receiptPath,receipt]]);
  const head = '3'.repeat(40), created = '4'.repeat(40), commit = '5'.repeat(40);
  let newTree, pullCreated, branch;
  async function client(path, method='GET', body) {
    const url = path.replace('repos/test-owner/sample','');
    if (url === '') return {full_name:'test-owner/sample',default_branch:'main'};
    if (url === '/git/ref/heads/main') return {object:{sha:head}};
    if (url === '/git/trees/' + head + '?recursive=1') return {sha:treeSha(live),tree:[...live].map(([path,f])=>({path,mode:f.mode,type:'blob',sha:f.sha}))};
    if (url === '/git/blobs/' + receipt.sha) return {encoding:'base64',content:receipt.bytes.toString('base64')};
    if (url.startsWith('/pulls?')) return pullCreated ? [pullCreated] : [];
    if (url === '/git/trees' && method==='POST') {newTree=body;return {sha:created};}
    if (url.startsWith('/git/ref/heads/dust-wave/update-')) throw Object.assign(Error(),{http:404});
    if (url === '/git/commits' && method==='POST') {assert.deepEqual(body.parents,[head]);return {sha:commit};}
    if (url === '/git/refs' && method==='POST') {branch=body.ref;return {};}
    if (url === '/pulls' && method==='POST') {
      assert.equal('refs/heads/'+body.head,branch);
      assert.equal(body.base,'main');
      return pullCreated={html_url:'https://github.com/test-owner/sample/pull/1'};
    }
    throw Error('Unexpected call: '+method+' '+url);
  }
  const deps = {client, getRelease:async()=>current,build:async(_settings,{recipe})=>({files:recipe===old?before:after})};
  const matching = await nativeUpdate(settings, true, { ...deps, getRelease: async () => old });
  assert.equal(matching.status, 'current');
  assert.equal(matching.targetVersion, old.version);
  assert.match(matching.message, /included in this installer/);
  assert.equal(newTree, undefined);
  assert.equal((await nativeUpdate(settings,false,deps)).status,'ready');
  assert.equal((await nativeUpdate(settings,true,deps)).url,pullCreated.html_url);
  assert.equal(newTree.base_tree,treeSha(live));
  assert.deepEqual(newTree.tree.map(entry=>entry.path).sort(),[receiptPath,'worker.js']);
  const nextReceipt=JSON.parse(newTree.tree.find(entry=>entry.path===receiptPath).content);
  assert.equal(nextReceipt.baseline,treeSha(after));
  assert.equal((await nativeUpdate(settings,true,deps)).url,pullCreated.html_url);
  live.set('worker.js',file('owner code'));
  assert.deepEqual((await nativeUpdate(settings,true,deps)).paths,['worker.js']);
});
