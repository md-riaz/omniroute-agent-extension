import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, lstatSync, symlinkSync, readlinkSync, linkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createOmniExtension, syncOmniModelsForAgentHome } from "../shared.ts";

test("native-browser Codex routes are excluded from fresh sync and stale cache; ordinary chat still works", async () => {
  const home = mkdtempSync(join(tmpdir(), "omni-native-route-"));
  const homeVar = "OMNI_TEST_NATIVE_ROUTE_HOME";
  const oldHome = process.env[homeVar];
  const oldFetch = globalThis.fetch;
  process.env[homeVar] = home;
  const providerOther = { baseUrl: "https://other.invalid/v1", models: [{ id: "untouched" }] };
  const modelFile = join(home, "models.json");
  mkdirSync(join(home, "omniroute-agent-extension"));
  writeFileSync(join(home, "omniroute-agent-extension", "config.json"), JSON.stringify({ serverUrl: "https://omniroute.example", providerName: "omni", apiKey: "fixture", includeModels: ["*"] }));
  writeFileSync(modelFile, JSON.stringify({ providers: { other: providerOther, omni: { baseUrl: "https://omniroute.example/v1", api: "openai-completions", models: [{ id: "cgpt-codex/think", api: "openai-completions" }, { id: "codex/gpt-6.2-sol", api: "openai-completions", cost: { input: 1 } }] } } }));
  const registrations: any[] = [], notices: string[] = [], calls: Array<{url:string;init?:RequestInit}> = [];
  let handler: any;
  const pi = { registerProvider(name: string, config: any) { registrations.push({name,config}); }, registerTool() {}, registerCommand(name: string, command: any) { if (name === "omni") handler = command.handler; }, on() {} };
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input); calls.push({url,init});
    if (url.endsWith("/v1/models")) return Response.json({data:[
      { id: "chatgpt-web-codex/luna", owned_by: "chatgpt-web-codex", targetFormat: "responses", toolCalling: true },
      { id: "cgpt-codex/think" },
      { id: "opaque-native-alias", parent: "chatgpt-web-codex/luna" },
      { id: "opaque-native-owner", owned_by: "cgpt-codex" },
      { id: "codex/gpt-6.2-sol", input_modalities: ["text","image"], pricing: {input:1,output:2}, context_length: 1000, max_output_tokens: 100 },
      { id: "cx/gpt-6.2-sol" }, { id: "chatgpt-web/gpt-5.6-luna-free"}, { id: "foo/chatgpt-web-codex-luna" }, { id: "combo-fallback" }
    ]});
    if (url.endsWith("/v1/chat/completions")) return Response.json({ choices:[{ message:{content:"ok"} }], usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3} });
    throw new Error(`Unexpected fixture request ${url}`);
  }) as typeof fetch;
  const opts = {homeEnvVar: homeVar, defaultHome: home};
  const ctx = {ui:{notify(message:string){notices.push(message);}}};
  const persisted = () => JSON.parse(readFileSync(modelFile,"utf8"));
  const ids = () => registrations.at(-1).config.models.map((m:any)=>m.id);
  try {
    await createOmniExtension(pi,opts);
    assert.equal(calls.length,0,"offline reload must not fetch");
    assert.deepEqual(ids(),["codex/gpt-6.2-sol"]);
    assert.deepEqual(persisted().providers.other,providerOther);
    assert(!persisted().providers.omni.models.some((m:any)=>m.id.startsWith("cgpt-codex/")),"stale entry must be pruned on disk");
    await syncOmniModelsForAgentHome(pi,opts);
    const models = registrations.at(-1).config.models;
    for (const id of ["chatgpt-web-codex/luna","cgpt-codex/think","opaque-native-alias","opaque-native-owner"]) assert(!ids().includes(id),`exclude ${id}`);
    for (const id of ["auto","codex/gpt-6.2-sol","cx/gpt-6.2-sol","chatgpt-web/gpt-5.6-luna-free","foo/chatgpt-web-codex-luna","combo-fallback"]) assert(ids().includes(id),`retain ${id}`);
    const model = models.find((m:any)=>m.id === "codex/gpt-6.2-sol");
    assert.equal(model.api,"openai-completions"); assert.equal(model.contextWindow,1000); assert.equal(model.maxTokens,100); assert.deepEqual(model.input,["text","image"]); assert.deepEqual(model.cost,{input:1,output:2,cacheRead:0,cacheWrite:0});
    assert.deepEqual(persisted().providers.other,providerOther);
    assert.deepEqual(persisted().providers.omni.models.map((m:any)=>m.id),ids());
    const before = calls.length;
    await handler("test chatgpt-web-codex/luna",ctx);
    assert.match(notices.at(-1)!,/native Codex/i);
    await handler("test cgpt-codex/think",ctx);
    assert.match(notices.at(-1)!,/native Codex/i);
    await handler("test omni/chatgpt-web-codex/luna",ctx);
    assert.match(notices.at(-1)!,/native Codex/i);
    assert.equal(calls.length,before,"unsupported smoke test must not issue requests");
    await handler("test chatgpt-web/gpt-5.6-luna-free",ctx);
    assert.equal(calls.length,before+1); const post = calls.at(-1)!;
    assert(post.url.endsWith("/v1/chat/completions")); assert.equal(post.init?.method,"POST");
    assert.equal(JSON.parse(String(post.init?.body)).model,"chatgpt-web/gpt-5.6-luna-free"); assert.match(notices.at(-1)!,/ok/);
  } finally {
    globalThis.fetch=oldFetch; if(oldHome===undefined) delete process.env[homeVar]; else process.env[homeVar]=oldHome;
    rmSync(home,{recursive:true,force:true});
  }
});

test("failed cached catalog replacement preserves original bytes and removes temporary file", async () => {
  const home = mkdtempSync(join(tmpdir(),"omni-atomic-catalog-"));
  const envName="OMNI_ATOMIC_CATALOG_HOME", oldHome=process.env[envName], oldResponses=process.env.OMNIROUTE_RESPONSES_MODELS;
  const rename=fs.renameSync, path=join(home,"models.json");
  const original=JSON.stringify({providers:{other:{baseUrl:"https://unrelated.invalid",apiKey:"unrelated-fixture",models:[{id:"keep"}]},omni:{models:[{id:"chatgpt-web-codex/luna",api:"openai-completions"},{id:"example/response",api:"openai-completions"}]}}},null,4)+"\n";
  let replacementAttempts=0, registration:any;
  process.env[envName]=home;
  process.env.OMNIROUTE_RESPONSES_MODELS="example/response";
  writeFileSync(path,original,{mode:0o640});
  const originalMode=statSync(path).mode&0o777;
  const pi={registerProvider(_name:string,config:any){registration=config},registerTool(){},registerCommand(){},on(){}};
  try {
    fs.renameSync=((source,target)=>{
      if(String(target)===path){
        replacementAttempts++;
        assert.equal(JSON.parse(readFileSync(source,"utf8")).providers.other.apiKey,"unrelated-fixture");
        throw Object.assign(new Error("synthetic rename denial"),{code:"EACCES"});
      }
      return rename(source,target);
    }) as typeof fs.renameSync;
    syncBuiltinESMExports();
    const opts={homeEnvVar:envName,defaultHome:home};
    await createOmniExtension(pi,opts);
    assert.equal(readFileSync(path,"utf8"),original,"failed replacement leaves exact original bytes");
    assert.equal(replacementAttempts,1);
    assert.deepEqual(registration.models.map((m:any)=>[m.id,m.api]),[["example/response","openai-responses"]]);
    assert.deepEqual(readdirSync(home).sort(),["models.json","omniroute-agent-extension"]);
    assert.match(readFileSync(join(home,"omniroute-agent-extension","connection.log"),"utf8"),/synthetic rename denial/);
    fs.renameSync=rename;
    syncBuiltinESMExports();
    await createOmniExtension(pi,opts);
    const saved=JSON.parse(readFileSync(path,"utf8"));
    assert.deepEqual(saved.providers.other,JSON.parse(original).providers.other);
    assert.deepEqual(saved.providers.omni.models,[{id:"example/response",api:"openai-responses"}]);
    if(process.platform!=="win32")assert.equal(statSync(path).mode&0o777,originalMode);
    assert.deepEqual(readdirSync(home).sort(),["models.json","omniroute-agent-extension"]);
  } finally {
    fs.renameSync=rename;
    syncBuiltinESMExports();
    if(oldHome===undefined)delete process.env[envName];else process.env[envName]=oldHome;
    if(oldResponses===undefined)delete process.env.OMNIROUTE_RESPONSES_MODELS;else process.env.OMNIROUTE_RESPONSES_MODELS=oldResponses;
    rmSync(home,{recursive:true,force:true});
  }
});

test("catalog sync refuses malformed existing content rather than replacing unrelated data",async()=>{
  const home=mkdtempSync(join(tmpdir(),"omni-malformed-catalog-"));
  const envName="OMNI_MALFORMED_CATALOG_HOME", oldHome=process.env[envName], oldFetch=globalThis.fetch,path=join(home,"models.json");
  const bytes='{"providers":{"unrelated": {"apiKey": "fixture"},';
  process.env[envName]=home;writeFileSync(path,bytes);
  globalThis.fetch=(async()=>Response.json({data:[{id:"ordinary/chat"}]}))as typeof fetch;
  const pi={registerProvider(){},registerTool(){},registerCommand(){},on(){}};
  try {
    await assert.rejects(syncOmniModelsForAgentHome(pi,{homeEnvVar:envName,defaultHome:home}));
    assert.equal(readFileSync(path,"utf8"),bytes);
    assert.deepEqual(readdirSync(home),["models.json"]);
  }finally{
    globalThis.fetch=oldFetch;
    if(oldHome===undefined)delete process.env[envName];else process.env[envName]=oldHome;
    rmSync(home,{recursive:true,force:true});
  }
});

test("atomic catalog update preserves intentional symlink identity and refuses dangling links",{skip:process.platform==="win32"},async()=>{
  const root=mkdtempSync(join(tmpdir(),"omni-linked-catalog-")),home=join(root,"home"),store=join(root,"store");
  mkdirSync(home);mkdirSync(store);
  const path=join(home,"models.json"),target=join(store,"catalog.json"),envName="OMNI_LINKED_CATALOG_HOME",oldHome=process.env[envName],oldFetch=globalThis.fetch,rename=fs.renameSync;
  const bytes=JSON.stringify({providers:{other:{models:[{id:"existing"}]},omni:{models:[{id:"cgpt-codex/think"}]}}});
  process.env[envName]=home;writeFileSync(target,bytes);symlinkSync(target,path);
  const originalLink=readlinkSync(path),resolvedTarget=fs.realpathSync(target);
  const pi={registerProvider(){},registerTool(){},registerCommand(){},on(){}};
  try {
    const opts={homeEnvVar:envName,defaultHome:home};
    fs.renameSync=((source,destination)=>{if(String(destination)===resolvedTarget)throw Object.assign(new Error("synthetic target denial"),{code:"EACCES"});return rename(source,destination)})as typeof fs.renameSync;
    syncBuiltinESMExports();
    await createOmniExtension(pi,opts);
    assert.equal(readFileSync(target,"utf8"),bytes);
    assert.equal(readlinkSync(path),originalLink);
    assert.deepEqual(readdirSync(store),["catalog.json"]);
    fs.renameSync=rename;syncBuiltinESMExports();
    await createOmniExtension(pi,opts);
    assert.equal(readlinkSync(path),originalLink);
    assert.deepEqual(JSON.parse(readFileSync(target,"utf8")).providers,{other:{models:[{id:"existing"}]},omni:{models:[]}});
    assert.deepEqual(readdirSync(store),["catalog.json"]);
    rmSync(target);
    globalThis.fetch=(async()=>Response.json({data:[{id:"ordinary/chat"}]}))as typeof fetch;
    await assert.rejects(syncOmniModelsForAgentHome(pi,opts));
    assert(lstatSync(path).isSymbolicLink());
    assert.equal(readlinkSync(path),originalLink);
    assert.deepEqual(readdirSync(store),[]);
  }finally{
    fs.renameSync=rename;syncBuiltinESMExports();globalThis.fetch=oldFetch;
    if(oldHome===undefined)delete process.env[envName];else process.env[envName]=oldHome;
    rmSync(root,{recursive:true,force:true});
  }
});

test("manual sync partial write and rename failures preserve exact bytes and clean up temporary files",async()=>{
  const home=mkdtempSync(join(tmpdir(),"omni-manual-atomic-"));
  const envName="OMNI_MANUAL_ATOMIC_HOME", oldHome=process.env[envName], oldFetch=globalThis.fetch;
  const path=join(home,"models.json"), write=fs.writeFileSync, rename=fs.renameSync;
  const bytes=JSON.stringify({providers:{other:{apiKey:"fixture",models:[{id:"keep"}]}}},null,4)+"\n";
  process.env[envName]=home;writeFileSync(path,bytes);
  globalThis.fetch=(async()=>Response.json({data:[{id:"ordinary/chat"}]}))as typeof fetch;
  const pi={registerProvider(){},registerTool(){},registerCommand(){},on(){}};
  const opts={homeEnvVar:envName,defaultHome:home};
  let partial=0, renamed=0;
  try {
    fs.writeFileSync=((target,data,options)=>{
      if(typeof target==="number"){partial++;write(target,"{partial");throw Object.assign(new Error("synthetic partial disk write"),{code:"ENOSPC"})}
      return write(target,data,options);
    })as typeof fs.writeFileSync;
    syncBuiltinESMExports();
    await assert.rejects(syncOmniModelsForAgentHome(pi,opts),/synthetic partial disk write/);
    assert.equal(partial,1);assert.equal(readFileSync(path,"utf8"),bytes);assert.deepEqual(readdirSync(home),["models.json"]);
    fs.writeFileSync=write;
    fs.renameSync=((source,target)=>{
      if(String(target)===path){renamed++;assert.deepEqual(JSON.parse(readFileSync(source,"utf8")).providers.other,JSON.parse(bytes).providers.other);throw new Error("synthetic manual rename failure")}
      return rename(source,target);
    })as typeof fs.renameSync;
    syncBuiltinESMExports();
    await assert.rejects(syncOmniModelsForAgentHome(pi,opts),/synthetic manual rename failure/);
    assert.equal(renamed,1);assert.equal(readFileSync(path,"utf8"),bytes);assert.deepEqual(readdirSync(home),["models.json"]);
    fs.renameSync=rename;syncBuiltinESMExports();
    await syncOmniModelsForAgentHome(pi,opts);
    assert.deepEqual(JSON.parse(readFileSync(path,"utf8")).providers.other,JSON.parse(bytes).providers.other);
    rmSync(path);
    await syncOmniModelsForAgentHome(pi,opts);
    if(process.platform!=="win32")assert.equal(statSync(path).mode&0o777,0o600);
    assert.deepEqual(readdirSync(home),["models.json"]);
  }finally{
    fs.writeFileSync=write;fs.renameSync=rename;syncBuiltinESMExports();globalThis.fetch=oldFetch;
    if(oldHome===undefined)delete process.env[envName];else process.env[envName]=oldHome;
    rmSync(home,{recursive:true,force:true});
  }
});

test("nonregular models.json is rejected before reading, and hard-linked files are unchanged",{skip:process.platform==="win32"},async()=>{
  const home=mkdtempSync(join(tmpdir(),"omni-nonregular-catalog-"));
  const path=join(home,"models.json"),other=join(home,"hardlink.json");
  const envName="OMNI_NONREGULAR_HOME",oldHome=process.env[envName],oldFetch=globalThis.fetch,read=fs.readFileSync;
  process.env[envName]=home;mkdirSync(path);
  globalThis.fetch=(async()=>Response.json({data:[{id:"ordinary/chat"}]}))as typeof fetch;
  const pi={registerProvider(){},registerTool(){},registerCommand(){},on(){}};
  const opts={homeEnvVar:envName,defaultHome:home};
  let catalogAttempts=0;
  try{
    fs.readFileSync=((target,options)=>{if(String(target)===path){catalogAttempts++;throw new Error("nonregular must not be read")}return read(target,options as any)})as typeof fs.readFileSync;
    syncBuiltinESMExports();
    await createOmniExtension(pi,opts);
    await assert.rejects(syncOmniModelsForAgentHome(pi,opts));
    assert.equal(catalogAttempts,0);
    assert(lstatSync(path).isDirectory());
    fs.readFileSync=read;syncBuiltinESMExports();
    rmSync(path,{recursive:true});
    const bytes=JSON.stringify({providers:{other:{models:[{id:"keep"}]},omni:{models:[{id:"cgpt-codex/think"}]}}});
    writeFileSync(path,bytes);linkSync(path,other);
    await createOmniExtension(pi,opts);
    await assert.rejects(syncOmniModelsForAgentHome(pi,opts));
    assert.equal(readFileSync(path,"utf8"),bytes);
    assert.equal(readFileSync(other,"utf8"),bytes);
    assert.equal(statSync(path).ino,statSync(other).ino);
    assert(!readdirSync(home).some(name=>name.endsWith(".tmp")));
  }finally{
    fs.readFileSync=read;syncBuiltinESMExports();globalThis.fetch=oldFetch;
    if(oldHome===undefined)delete process.env[envName];else process.env[envName]=oldHome;
    rmSync(home,{recursive:true,force:true});
  }
});

test("atomic replacement refuses a different POSIX owner or group", { skip: process.platform === "win32" }, async () => {
  const home = mkdtempSync(join(tmpdir(), "omni-owner-catalog-"));
  const path = join(home, "models.json");
  const envName = "OMNI_OWNER_CATALOG_HOME", oldHome = process.env[envName], oldFetch = globalThis.fetch;
  const fstat = fs.fstatSync;
  const original = JSON.stringify({ providers: { other: { models: [{ id: "keep" }] } } });
  writeFileSync(path, original);
  process.env[envName] = home;
  globalThis.fetch = (async () => Response.json({ data: [{ id: "ordinary/chat" }] })) as typeof fetch;
  const pi = { registerProvider() {}, registerTool() {}, registerCommand() {}, on() {} };
  try {
    fs.fstatSync = ((fd, options) => {
      const actual = fstat(fd, options as any);
      return { ...actual, gid: Number(actual.gid) + 1 };
    }) as typeof fs.fstatSync;
    syncBuiltinESMExports();
    await assert.rejects(syncOmniModelsForAgentHome(pi, { homeEnvVar: envName, defaultHome: home }), /owner or group/);
    assert.equal(readFileSync(path, "utf8"), original);
    assert.deepEqual(readdirSync(home), ["models.json"]);
  } finally {
    fs.fstatSync = fstat;
    syncBuiltinESMExports();
    globalThis.fetch = oldFetch;
    if (oldHome === undefined) delete process.env[envName]; else process.env[envName] = oldHome;
    rmSync(home, { recursive: true, force: true });
  }
});
