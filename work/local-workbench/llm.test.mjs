import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLlmService, extractJson} from './llm.mjs';

const tempConfig=async()=>join(await mkdtemp(join(tmpdir(),'llm-test-')),'llm.json');
const reply=(content,extra={})=>new Response(JSON.stringify({model:'m1',choices:[{message:{content},finish_reason:'stop'}],...extra}),{status:200});

test('extractJson accepts fenced, prefixed and think-wrapped replies',()=>{
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'),{a:1});
  assert.deepEqual(extractJson('<think>{"no":1}</think>结论：{"a":2}'),{a:2});
  assert.equal(extractJson('no json'),null);
});

test('saved key is never returned and the file is private',async()=>{
  const configPath=await tempConfig();
  const service=createLlmService({configPath,env:{}});
  const view=await service.saveConfig({baseUrl:'https://api.example.com/v1',model:'m1',apiKey:'sk-secret',apiKeyEnv:''});
  assert.equal(view.hasKey,true);
  assert.equal(JSON.stringify(view).includes('sk-secret'),false);
  assert.equal((await stat(configPath)).mode&0o777,0o600);
  // Saving again without a key keeps the stored one; clearKey removes it.
  assert.equal((await service.saveConfig({model:'m2'})).hasKey,true);
  assert.equal(JSON.parse(await readFile(configPath,'utf8')).apiKey,'sk-secret');
  assert.equal((await service.saveConfig({clearKey:true})).hasKey,false);
});

test('invalid settings are rejected',async()=>{
  const service=createLlmService({configPath:await tempConfig(),env:{}});
  await assert.rejects(service.saveConfig({baseUrl:'ftp://x'}),/http/);
  await assert.rejects(service.saveConfig({model:''}),/模型/);
});

test('analyze sends the key and context, then parses the JSON reply',async()=>{
  const calls=[];
  const fetcher=async(url,init)=>{calls.push({url,init});return reply('{"verdict":"watch","summary":"等待放量"}');};
  const configPath=await tempConfig();
  const service=createLlmService({configPath,fetcher,env:{MY_KEY:'env-key'}});
  await service.saveConfig({baseUrl:'https://api.example.com/v1/',model:'m1',fallbackModel:'',apiKeyEnv:'MY_KEY'});
  const out=await service.analyze({symbol:'600519.SH'});
  assert.equal(out.result.verdict,'watch');
  assert.equal(calls[0].url,'https://api.example.com/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization,'Bearer env-key');
  const body=JSON.parse(calls[0].init.body);
  assert.equal(body.messages[1].content,'{"symbol":"600519.SH"}');
  assert.deepEqual(body.response_format,{type:'json_object'});
});

test('falls back to the second model and retries without response_format',async()=>{
  const seen=[];
  const fetcher=async(_url,init)=>{
    const body=JSON.parse(init.body);seen.push([body.model,Boolean(body.response_format)]);
    if(body.model==='bad')return new Response('{"error":{"message":"down"}}',{status:503});
    if(body.response_format)return new Response('{"error":{"message":"response_format unsupported"}}',{status:400});
    return reply('{"verdict":"avoid"}');
  };
  const service=createLlmService({configPath:await tempConfig(),fetcher,env:{}});
  await service.saveConfig({model:'bad',fallbackModel:'good'});
  const out=await service.analyze({});
  assert.equal(out.result.verdict,'avoid');
  assert.deepEqual(seen,[['bad',true],['good',true],['good',false]]);
});

test('connection failures produce a readable message',async()=>{
  const service=createLlmService({configPath:await tempConfig(),fetcher:async()=>{throw new TypeError('fetch failed');},env:{}});
  await service.saveConfig({model:'m',fallbackModel:''});
  await assert.rejects(service.analyze({}),/无法连接 LLM 服务/);
});
