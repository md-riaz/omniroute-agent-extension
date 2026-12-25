import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import compat from "../compat.ts";
import omp from "../omp.ts";
import { syncOmniModelsForAgentHome } from "../shared.ts";

test("explicit Responses transport follows config on sync, cached reload and smoke tests; chat and native exclusions remain safe", async () => {
  const root = mkdtempSync(join(tmpdir(), "omni-response-routing-"));
  const trackedEnv = ["PI_CODING_AGENT_DIR","PRIME_AGENT_CODING_AGENT_DIR","OMP_HOME","OMNIROUTE_RESPONSES_MODELS"];
  const prev = Object.fromEntries(trackedEnv.map(k=>[k,process.env[k]]));
  const requests: any[] = [];
  const server = createServer(async (req,res)=>{
    let raw=""; for await(const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({path:req.url,method:req.method,body,auth:req.headers.authorization});
    res.setHeader("Content-Type","application/json");
    if(req.url==="/v1/models") return res.end(JSON.stringify({data:[{id:"plain-chat"},{id:"generic-responses/test",pricing:{input:1,output:2},context_length:10000,max_output_tokens:1000},{id:"generic-responses/error"},{id:"chatgpt-web-codex/luna"},{id:"cgpt-codex/think"}]}));
    if(req.url==="/v1/chat/completions" && body.model==="plain-chat" && body.messages && body.stream===false) return res.end(JSON.stringify({choices:[{message:{content:"chat-ok"}}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}}));
    if(req.url==="/v1/responses" && body.model==="generic-responses/test" && body.input && !body.messages && body.stream===false) return res.end(JSON.stringify({object:"response",id:"resp_fixture",status:"completed",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:"responses-ok",annotations:[]}]}],usage:{input_tokens:2,output_tokens:1,total_tokens:3}}));
    if(req.url==="/v1/responses" && body.model==="generic-responses/error"){res.statusCode=400;return res.end(JSON.stringify({error:{message:"synthetic response failure"}}));}
    res.statusCode=422;res.end(JSON.stringify({error:{message:"unexpected transport/body"}}));
  });
  try {
    server.listen(0,"127.0.0.1"); await once(server,"listening");
    const base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
    delete process.env.OMNIROUTE_RESPONSES_MODELS;
    for(const [name,entry,env] of [["pi",compat,"PI_CODING_AGENT_DIR"],["prime",compat,"PRIME_AGENT_CODING_AGENT_DIR"],["omp",omp,"OMP_HOME"]] as const){
      for(const key of trackedEnv.slice(0,3)) delete process.env[key];
      const home = join(root,name); process.env[env]=home;
      mkdirSync(join(home,"omniroute-agent-extension"),{recursive:true});
      const conf = join(home,"omniroute-agent-extension","config.json");
      const modelFile = join(home,"models.json");
      const config = {serverUrl:base,apiKey:"synthetic-local-token",providerName:"omni",responsesModels:["generic-responses/*","chatgpt-web-codex/*","cgpt-codex/*"]};
      writeFileSync(conf,JSON.stringify(config));
      let registration:any, handler:any; const notices: Array<{message:string;level:string}>=[];
      const pi={registerProvider(_name:string, cfg:any){registration=cfg},registerTool(){},registerCommand(name:string,command:any){if(name==="omni")handler=command.handler},on(){}};
      const opts={homeEnvVar:env,defaultHome:home};
      await syncOmniModelsForAgentHome(pi,opts);
      const api=(id:string)=>registration.models.find((m:any)=>m.id===id)?.api;
      assert.equal(api("plain-chat"),"openai-completions");
      assert.equal(api("generic-responses/test"),"openai-responses");
      assert.equal(api("auto"),"openai-completions");
      assert.equal(api("chatgpt-web-codex/luna"),undefined); assert.equal(api("cgpt-codex/think"),undefined);
      const selected=registration.models.find((m:any)=>m.id==="generic-responses/test");
      assert.deepEqual(selected.cost,{input:1,output:2,cacheRead:0,cacheWrite:0}); assert.equal(selected.contextWindow,10000);assert.equal(selected.maxTokens,1000);
      const persisted = ()=>JSON.parse(readFileSync(modelFile,"utf8")).providers.omni.models;
      assert.equal(persisted().find((m:any)=>m.id==="generic-responses/test").api,"openai-responses");
      await entry(pi); assert.equal(api("generic-responses/test"),"openai-responses");
      const ctx={ui:{notify(message:string,level:string){notices.push({message,level})}}};
      await handler("test plain-chat",ctx); assert.match(notices.at(-1)!.message,/chat-ok/); assert.equal(requests.at(-1).path,"/v1/chat/completions");
      await handler("test generic-responses/test",ctx); assert.match(notices.at(-1)!.message,/responses-ok/); assert.equal(requests.at(-1).path,"/v1/responses");
      assert.equal(requests.at(-1).auth,"Bearer synthetic-local-token");
      const beforeError=requests.length;await handler("test generic-responses/error",ctx);assert.match(notices.at(-1)!.message,/400.*synthetic response failure/);assert.equal(requests.length,beforeError+1,"must not silently fall back to chat");
      const beforeNative=requests.length;await handler("test chatgpt-web-codex/luna",ctx);await handler("test cgpt-codex/think",ctx);assert.match(notices.at(-1)!.message,/native Codex/i);assert.equal(requests.length,beforeNative);
      writeFileSync(conf,JSON.stringify({...config,responsesModels:[]})); await entry(pi);
      assert.equal(api("generic-responses/test"),"openai-completions","configuration flip applies even offline");
      process.env.OMNIROUTE_RESPONSES_MODELS="generic-responses/*";await entry(pi);assert.equal(api("generic-responses/test"),"openai-responses"); delete process.env.OMNIROUTE_RESPONSES_MODELS;
    }
  } finally {
    server.closeAllConnections(); if(server.listening) await new Promise<void>(resolve=>server.close(()=>resolve()));
    for(const k of trackedEnv){if(prev[k]===undefined)delete process.env[k];else process.env[k]=prev[k];}
    rmSync(root,{recursive:true,force:true});
  }
});
