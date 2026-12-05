import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { nativeDeploy, nativeDeployStatus, nativeWorkflow } from '../src/native-deploy.mjs';
import { installationId } from '../src/catalog.mjs';

const head = '7'.repeat(40), accountId = 'd'.repeat(32);
const input = { accountId, cloudflareToken: 'private-token' };

function fixture(product, options = {}) {
  const s = { product, owner:'Studios', repo:'site', workerName:'stage-site', workerUrl:'https://api.example.com', siteUrl:'https://work.example.com' };
  const state = {data:{account:accountId}, async save() { assert.doesNotMatch(JSON.stringify(this.data),/private-token|private-binding/); }};
  const rules = new Map(), tags=new Map(), envs=new Map(), calls=[], secrets=[];
  const config = { trusted:true, runStatus:'queued', outcome:'success', sha:head, cfMatch:true, dns:true, health:true, ...options };
  const missing=()=>{throw Object.assign(Error('missing'),{http:404});};
  const base='repos/Studios/site';
  const job=()=>state.data.nativeRun;
  function run(){ return {id:291,head_sha:head,path:config.qualifiedPath?'Studios/site/.github/workflows/dust-wave-setup.yml@'+job().tag:'.github/workflows/dust-wave-setup.yml',event:'workflow_dispatch',
    display_title:'Install Worker '+job().tag,head_repository:{id:93},run_attempt:config.rerun?2:1,status:config.runStatus,conclusion:config.outcome}; }
  const client=async (url,method='GET',body)=>{
    assert(url.startsWith(base));
    const path=url.slice(base.length);
    calls.push({path,method,body});
    if (!path) return {id: config.trusted?93:103, full_name:'Studios/site',private:false,permissions:{admin:true}};
    if (path.startsWith('/git/ref/tags/')) return tags.get(path.slice(14)) || missing();
    if (path==='/git/refs'&&method==='POST') {tags.set(job().tag,{ref:body.ref,object:{sha:body.sha,type:'commit'}}); return {};}
    if (path.startsWith('/git/refs/tags/')&&method==='DELETE'){ tags.delete(job().tag); return {}; }
    if(path==='/rulesets'&&method==='POST'){rules.set(80,{id:80,...body});return {id:80};}
    if(path==='/rulesets/80'){ if(method==='DELETE'){rules.delete(80);return {};} return rules.get(80)||missing();}
    if(path.startsWith('/environments/')){
      const [, , tag, action]=path.split('/');
      if (action==='deployment-branch-policies'){
        if(method==='POST'){envs.get(tag).policy=body;return {id:127,...body};}
        return {total_count:1,branch_policies:[{...envs.get(tag).policy,...(config.insecure && {type:'branch'})}]};
      }
      if(action==='secrets'&&method==='DELETE') return {};
      if(method==='PUT'){envs.set(tag,{id:83,...body});return envs.get(tag);}
      if(method==='DELETE'){if(config.cleanupFails) throw Error('GitHub unavailable');envs.delete(tag);return {};}
      return envs.get(tag)||missing();
    }
    if(path.endsWith('/dispatches')) {
      assert.equal(method,'POST');assert.deepEqual(body,{ref:job().tag,inputs:{revision:head},return_run_details:true});
      if(config.lost)throw Error('connection dropped');return {workflow_run_id:291};
    }
    if(path==='/actions/runs/291')return run();
    if(path.includes('/runs?')) return {workflow_runs:[{...run(),display_title:'wrong'},run()]};
    if(path==='/pages')return {build_type:'workflow',html_url:s.siteUrl,cname:new URL(s.siteUrl).hostname};
    if(path.includes('/deployments?'))return [{id:90,environment:'github-pages',sha:config.sha}];
    if(path.startsWith('/deployments/90/statuses'))return [{state:'success'}];
    if(path==='/pages/health')return {domain:{host:new URL(s.siteUrl).hostname,is_served_by_pages:true,responds_to_https:config.health}};
    throw Error('Unexpected '+method+' '+url);
  };
  const deps={
    github:async()=>client,state:async()=>state,
    prepare:async()=>({c:{key:input.cloudflareToken},settings:s,state,domain:'example.com',materializeSecrets:async()=>({admin:'private-binding'})}),
    configure:async()=>({head,priorHead:head,repoId:93}),
    secret:async(slug,key,value,tag)=>{ assert.equal(slug,'Studios/site');assert.equal(tag,job().tag);secrets.push({key,value}); },
    pages:async(s,action)=>{
      if(action==='pages-dns'&&!config.dns)throw Error('Add this CNAME with your DNS provider.');
      return {records:[{name:'work.example.com',type:'CNAME',value:'studios.github.io'}]};
    },
    revision:async()=>'active-deployment',
    request: async url => {
      const id='11111111-1111-4111-8111-111111111111';
      if(url.endsWith('/deployments'))return {result:{deployments:[{id:'active-deployment',versions:[{version_id:id,percentage:config.split?40:100}]}]}};
      if(url.endsWith('/versions/'+id))return {result:{id,resources:{bindings:[{name:'DUST_WAVE_INSTALL_ID',text:installationId(s)},{name:'DUST_WAVE_RELEASE_SHA',text:config.cfMatch?head:'f'.repeat(40)},{name:'DUST_WAVE_SETUP_RUN',text:'291'}]}}};
      if(url.includes('/workers/domains?'))return {result:[{hostname:'api.example.com',service:config.otherRoute?'another':s.workerName}]};
      throw Error('Unexpected Cloudflare URL '+url);
    },
    sample:async()=>null,
  };
  return {state,config,calls,secrets,s,envs,tags,
    start:()=>nativeDeploy(input,s,{},deps),check:()=>nativeDeployStatus(input,s,{},deps)};
}

for(const p of ['scheduler','pool','portfolio','store']){
  test(p+' installs only after its exact Cloudflare release and site are verified',async()=>{
    const f=fixture(p,{dns:false});
    const start=await f.start(); assert.equal(start.status,'building');assert(!start.deployed);assert(!start.adminUrl);
    assert.equal(f.secrets.length,2);assert.equal(f.secrets[0].value,input.cloudflareToken);
    assert.equal(JSON.parse(f.secrets[1].value).secrets.admin,'private-binding');
    assert.equal((await f.check()).status,'building');
    f.config.runStatus='completed';
    if(p!=='scheduler'){
      f.config.sha='a'.repeat(40);
      const pending=await f.check();assert.equal(pending.status,'pages-pending');assert.equal(pending.records[0].type,'CNAME');
      assert.equal(f.state.data.deployed,undefined); f.config.sha=head;f.config.health=false;
      assert.equal((await f.check()).status,'pages-pending');f.config.health=true;
    }
    const ready=await f.check();assert.equal(ready.deployed,true);assert.equal(ready.adminUrl,'https://work.example.com/admin/');
    assert.equal(f.state.data.deployed,'active-deployment');assert.equal(f.envs.size,0);assert.equal(f.tags.size,0);
    const deletes=f.calls.filter(c=>c.method==='DELETE').map(c=>c.path);
    assert(deletes[0].includes('/secrets/'));assert(deletes[1].includes('/secrets/'));
    assert.equal(f.calls.filter(c=>c.path.endsWith('/dispatches')).length,1);
    if(p==='scheduler')assert(!f.calls.some(c=>c.path==='/pages'));
  });
}
test('an interrupted dispatch recovers by exact run metadata without a second dispatch',async()=>{
  const f=fixture('scheduler',{lost:true,qualifiedPath:true});
  await f.start();assert.equal(f.state.data.nativeRun.runId,undefined);
  assert.equal((await f.start()).runUrl,'https://github.com/Studios/site/actions/runs/291');
  assert.equal(f.calls.filter(c=>c.path.endsWith('/dispatches')).length,1);
});
test('unsafe environment or replaced repository stops credentials, deployment or cleanup',async()=>{
  const f=fixture('scheduler',{insecure:true});
  await assert.rejects(f.start(),/restricted/);assert.equal(f.secrets.length,0);
  const other=fixture('store');await other.start();other.config.trusted=false;
  await assert.rejects(other.check(),/repository identity/);assert.equal(other.envs.size,1);
});
test('cleanup failure can be retried; a Worker at another revision never opens the admin',async()=>{
  const f=fixture('scheduler');await f.start();f.config.runStatus='completed';f.config.cleanupFails=true;
  await assert.rejects(f.check(),/GitHub unavailable/); assert.equal(f.state.data.deployed,undefined);
  f.config.cleanupFails=false; f.config.cfMatch=false;
  assert.equal((await f.check()).status,'building');assert.equal(f.envs.size,0);assert.equal(f.state.data.deployed,undefined);
  f.config.cfMatch=true;f.config.split=true;assert.equal((await f.check()).status,'building');
  f.config.split=false;f.config.otherRoute=true;assert.equal((await f.check()).status,'building');
  f.config.otherRoute=false;assert.equal((await f.check()).status,'ready');
});
test('failed runs revoke secrets and explicit retries use a different protected tag',async()=>{
  const f=fixture('pool');assert.equal((await f.check()).status,'not-started'); await f.start();
  const original=f.state.data.nativeRun.tag; f.config.runStatus='completed';f.config.outcome='failure';
  assert.equal((await f.check()).status,'failed');assert.equal(f.envs.size,0);
  assert.equal((await f.start()).status,'building');assert.notEqual(f.state.data.nativeRun.tag,original);
});
test('an unexpected rerun removes temporary credentials before returning to setup',async()=>{
  const f=fixture('scheduler');await f.start();f.config.rerun=true;
  assert.equal((await f.check()).status,'failed');assert.equal(f.envs.size,0);assert.equal(f.state.data.deployed,undefined);
});
test('release workflow only dispatches pinned code and exposes credentials to its deploy step',async()=>{
  for(const p of ['scheduler','pool','portfolio','store']){
    const files=await nativeWorkflow(p);const flow=parse(files['.github/workflows/dust-wave-setup.yml']);
    assert.deepEqual(Object.keys(flow.on),['workflow_dispatch']);assert.deepEqual(Object.keys(flow.on.workflow_dispatch.inputs),['revision']);
    assert.deepEqual(flow.permissions,{contents:'read'});const job=flow.jobs.install;assert.match(job.environment,/github\.ref_name/);
    assert.equal(job.steps.filter(s=>s.env).length,1);assert.match(job.steps.at(-1).env.DUST_WAVE_SETUP,/secrets/);
    assert(job.steps.filter(s=>s.uses).every(s=>/@[a-f\d]{40}$/.test(s.uses)));assert.equal(job.steps[0].with['persist-credentials'],false);
    assert.equal(job.steps.find(s=>s.uses?.startsWith('ruby/')).with['bundler-cache'],p==='scheduler');
  }
});
