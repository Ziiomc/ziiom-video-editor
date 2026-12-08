'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { remoteConfig, wanOptions, buildWorkflow, client, checkRemote, runRemote, downloadMp4, MODELS } = require('../src/remote-video');
const sample = { prompt:'An original Nordic singer in a modern concert studio', aspect:'9_16', seconds:10, tier:'720', mode:'text2video' };
const config = remoteConfig('https://worker.example/base', 'private-token');
const mp4 = Buffer.from('00000018667479706d70343200000000','hex');
const json = obj => new Response(JSON.stringify(obj), {headers:{'content-type':'application/json'}});
const id = 'fake-job-01';
const file = {filename:'scene_00001_.mp4',type:'output',subfolder:'ziiom'};
test('HTTPS private endpoint, auth stripped of Bearer prefix, no redirect or URL credentials', async () => {
  assert.throws(() => remoteConfig('http://worker.example'));
  assert.throws(() => remoteConfig('https://name:key@worker.example'));
  assert.throws(() => remoteConfig('https://worker.example/?key=abc'));
  assert.equal(remoteConfig('http://localhost:8188','Bearer test').token,'test');
  const c = client(config, async (url, init) => {
    assert.equal(url,'https://worker.example/base/system_stats');
    assert.equal(init.headers.Authorization,'Bearer private-token');
    assert.equal(init.redirect,'error');
    return json({devices:[]});
  });
  assert.deepEqual(await c.json('/system_stats'),{devices:[]});
});
test('workflow renders a padded width, center crops to native vertical 720 and trims to exactly 240 frames',()=>{
  const o = wanOptions(sample, 7);
  const graph = buildWorkflow(o);
  assert.equal(graph[55].inputs.length,241);
  assert.equal(graph[55].inputs.width,736);
  assert.equal(graph[59].inputs.width,720);
  assert.equal(graph[59].inputs.height,1280);
  assert.equal(graph[59].inputs.x,8);
  assert.equal(graph[60].inputs.length,240);
  assert.equal(graph[57].inputs.fps,24);
  assert.equal(graph[3].inputs.seed,7);
  assert.throws(()=>wanOptions({...sample,aspect:'1_1'},7));
  assert.throws(()=>wanOptions({...sample,tier:'480'},7));
});
test('connection check reads CUDA and models, never generates',async()=>{
  const c = client(config,async (url,init)=>{
    assert.equal(init.method,undefined);
    if (url.endsWith('/system_stats')) return json({devices:[{type:'cuda'}]});
    return json([MODELS[url.split('/').at(-1)]]);
  });
  assert.equal((await checkRemote(c)).available,true);
  const noGpu = client(config,async url=>url.endsWith('/system_stats')?json({devices:[{type:'cpu'}]}):json([]));
  assert.equal((await checkRemote(noGpu)).available,false);
});
test('uploads optional image, queues once, polls, and streams a result without forwarding auth to another origin',async()=>{
  let submitted=0, polls=0; const signal=new AbortController().signal;
  const c = client(config,async (url,init)=>{
    const route=new URL(url).pathname;
    assert.equal(new URL(url).origin,'https://worker.example');
    if (route.endsWith('/upload/image')) {assert.match(init.body.get('image').name,/^ref-.*\.png$/); return json({name:'ref.png',subfolder:''});}
    if (route.endsWith('/prompt')) {
      submitted++; const data=JSON.parse(init.body);
      assert.equal(data.prompt[56].inputs.image,'ref.png');
      assert.deepEqual(data.prompt[55].inputs.start_image,['56',0]);
      return json({prompt_id:id});
    }
    if (route.endsWith('/history/'+id)) return json(++polls===1 ? {} : {[id]:{outputs:{58:{images:[file]}},status:{completed:true}}});
    if (route.endsWith('/view')) {assert.equal(new URL(url).searchParams.get('type'),'output');return new Response(mp4);}
    assert.fail(route);
  });
  const job=await runRemote(c,wanOptions({...sample,mode:'image2video'},1),{mime:'image/png',bytes:Buffer.from('image')},signal,()=>{},async()=>{});
  assert.equal(job.id,id);
  assert.equal(submitted,1);
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'remote-video-'));
  try {
    const dst=path.join(folder,'out.mp4');
    await downloadMp4(c,job.file,dst,signal);
    assert.deepEqual(await fs.readFile(dst),mp4);
  } finally { await fs.rm(folder,{recursive:true,force:true}); }
});
test('does not save HTML or unbounded video and removes a partial file',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'remote-video-'));
  try {
    const dst=path.join(folder,'out.mp4'), signal=new AbortController().signal;
    await assert.rejects(downloadMp4(client(config,async()=>new Response('<html>login</html>')),file,dst,signal),/MP4 válido/);
    await assert.rejects(fs.access(dst));
    await assert.rejects(downloadMp4(client(config,async()=>new Response(mp4)),file,dst,signal,8),/límite/);
    await assert.rejects(fs.access(dst));
  } finally { await fs.rm(folder,{recursive:true,force:true}); }
});
test('authentication and inference failures are not reported as success and requests are never rerun',async()=>{
  const signal=new AbortController().signal;
  await assert.rejects(checkRemote(client(config,async()=>new Response('denied',{status:403}))),/HTTP 403/);
  let attempts=0;
  const c=client(config,async url=>{
    if (url.endsWith('/prompt')) {attempts++;return json({prompt_id:id});}
    return json({[id]:{status:{status_str:'error'}}});
  });
  await assert.rejects(runRemote(c,wanOptions(sample,7),null,signal,()=>{}),/ID: fake-job-01/);
  assert.equal(attempts,1);
});
