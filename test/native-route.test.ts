import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
