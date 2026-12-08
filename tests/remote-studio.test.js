'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname,'../src',name),'utf8');

test('Escenas IA opens with a light remote preset; the Configure, Test, Generate and Add buttons reach the correct APIs', async () => {
  const html=source('index.html'), script=source('cosmos-studio.js');
  const nodes=new Map();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) nodes.set(match[1],{
    events:{}, classes:new Set(),
    addEventListener(name,fn){this.events[name]=fn;},
    classList:{ toggle(){},add(){},remove(){} },
    replaceChildren(){}, setAttribute(){}, pause(){}, load(){}, appendChild(){}, value:''
  });
  const get=id=>nodes.get(id);
  const trigger=(id,event='click')=>get(id).events[event]({target:get(id)});
  const options=list=>list.map(value=>({value}));
  get('videoProvider').value='comfy';
  get('cosmosAspect').options=options(['16_9','9_16','1_1','4_3','3_4']);
  get('cosmosSeconds').options=options(['1','2','3','4','5','6','7','8','10']);
  const calls=[];
  const result={path:'C:/Videos/clip.mp4',seconds:10,aspect:'9_16'};
  const window={
    dispatchEvent(){}, ziiomAddGeneratedVideo:(v)=>calls.push(['add',v]),
    cosmosDesktop:{
      status:async()=>({remoteConfigured:true,keyConfigured:false}), library:async()=>[],
      configureRemote:async (...args)=>calls.push(['connect',...args]),
      testRemote:async()=>{calls.push(['test']);return {available:true,detail:'GPU remota lista'};},
      generate:async opts=>{calls.push(['generate',opts]); return result;},
      onProgress(){}
    }
  };
  const document={
    getElementById:get,querySelectorAll:()=>[],createElement:()=>({}),
    body:{classList:{toggle(){}}}
  };
  vm.runInNewContext(script,{window,document,Event});
  assert.equal(get('cosmosSeconds').value,'10');
  assert.equal(get('cosmosAspect').value,'9_16');
  assert.equal(get('cosmosTier').value,'720');
  get('comfyUrl').value='https://worker.example';
  get('comfyToken').value='temporary';
  await trigger('comfyConnect');
  assert.deepEqual(calls[0],['connect','https://worker.example','temporary']);
  assert.equal(get('comfyToken').value,'');
  await trigger('comfyTest');
  assert.equal(get('cosmosConnectionResult').textContent,'GPU remota lista');
  get('cosmosPrompt').value='A Nordic stage performance';
  await trigger('cosmosGenerate');
  assert.equal(calls[2][1].provider,'comfy');
  assert.equal(calls[2][1].seconds,10);
  trigger('cosmosAddToEditor');
  assert.deepEqual(calls[3],['add',result]);
  get('videoProvider').value='cosmos';
  trigger('videoProvider','change');
  assert.equal(get('cosmosTier').value,'480');
  assert.equal(get('cosmosSeconds').value,'3');
  assert.equal(get('cosmosSeconds').options.at(-1).disabled,true);
});
