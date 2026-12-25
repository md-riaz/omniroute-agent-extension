// Opt-in runtime qualification: bun test/omp-responses.integration.ts.
// Uses the actual pinned OMP pi-ai stream dispatcher and only loopback fixtures.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { syncOmniModelsForAgentHome } from "../shared.ts";

const home = mkdtempSync(join(tmpdir(),"omni-omp-sdk-"));
const envName = "OMNI_TEST_SDK_HOME";
const prev = process.env[envName];
process.env[envName] = home;
const calls: any[] = [];
const usage = {input_tokens: 8, input_tokens_details:{cached_tokens:2}, output_tokens:4, output_tokens_details:{reasoning_tokens:0}, total_tokens:12};
const content=(text:string)=>({type:"output_text",text,annotations:[]});
const message=(text:string)=>({type:"message",id:"msg_fixture",role:"assistant",status:"completed",content:[content(text)]});
const fn={type:"function_call",id:"fc_fixture",call_id:"call_fixture",name:"lookup",arguments:'{"name":"fixture"}',status:"completed"};
function events(text:string,withTool:boolean) {
  const msg=message(text);
  const output=withTool?[msg,fn]:[msg];
  const items:any[]=[
    {type:"response.created",response:{id:"resp_fixture",status:"in_progress",output:[]}},
    {type:"response.output_item.added",output_index:0,item:{...msg,status:"in_progress",content:[]}},
    {type:"response.content_part.added",output_index:0,item_id:msg.id,content_index:0,part:content("")},
    {type:"response.output_text.delta",output_index:0,item_id:msg.id,content_index:0,delta:text.slice(0,3)},
    {type:"response.output_text.delta",output_index:0,item_id:msg.id,content_index:0,delta:text.slice(3)},
    {type:"response.output_text.done",output_index:0,item_id:msg.id,content_index:0,text},
    {type:"response.content_part.done",output_index:0,item_id:msg.id,content_index:0,part:content(text)},
    {type:"response.output_item.done",output_index:0,item:msg}
  ];
  if(withTool) items.push(
    {type:"response.output_item.added",output_index:1,item:{...fn,status:"in_progress",arguments:""}},
    {type:"response.function_call_arguments.delta",output_index:1,item_id:fn.id,delta:'{"name":'},
    {type:"response.function_call_arguments.delta",output_index:1,item_id:fn.id,delta:'"fixture"}'},
    {type:"response.function_call_arguments.done",output_index:1,item_id:fn.id,arguments:fn.arguments},
    {type:"response.output_item.done",output_index:1,item:fn}
  );
  items.push({type:"response.completed",response:{object:"response",id:"resp_fixture",status:"completed",output,usage}});
  return items.map((event,sequence_number)=>({...event,sequence_number}));
}
const server=createServer(async(req,res)=>{
  let raw=""; for await(const chunk of req)raw+=chunk;
  const body=raw?JSON.parse(raw):undefined;calls.push({path:req.url,auth:req.headers.authorization,body});
  if(req.url==="/v1/models") {res.setHeader("Content-Type","application/json");return res.end(JSON.stringify({data:[{id:"fixture-response"},{id:"fixture-error"},{id:"fixture-chat"}]}));}
  if(req.url==="/v1/responses"&&body.model==="fixture-error") {res.statusCode=400;res.setHeader("Content-Type","application/json");return res.end(JSON.stringify({error:{message:"synthetic upstream error",type:"invalid_request_error",code:"bad_fixture"}}));}
  res.setHeader("Content-Type","text/event-stream");
  if(req.url==="/v1/responses"&&body.model==="fixture-response") {
    const follow=Array.isArray(body.input)&&body.input.some((i:any)=>i.type==="function_call_output");
    for(const event of events(follow?"done":"checking",!follow)) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    return res.end();
  }
  if(req.url==="/v1/chat/completions"&&body.model==="fixture-chat") {
    const chunks=[{choices:[{index:0,delta:{role:"assistant",content:"chat-ok"},finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:"stop"}]}, {choices:[],usage:{prompt_tokens:8,completion_tokens:4,total_tokens:12}}];
    for(const chunk of chunks)res.write(`data: ${JSON.stringify({id:"chat_fixture",object:"chat.completion.chunk",created:0,model:"fixture-chat",...chunk})}\n\n`);
    return res.end("data: [DONE]\n\n");
  }
  return res.end();
});
try {
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const base=`http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  mkdirSync(join(home,"omniroute-agent-extension"));
  writeFileSync(join(home,"omniroute-agent-extension","config.json"),JSON.stringify({serverUrl:base,apiKey:"synthetic-sdk-key",providerName:"omni",responsesModels:["fixture-response","fixture-error"]}));
  let cfg:any;
  await syncOmniModelsForAgentHome({registerProvider(_name,config){cfg=config},registerTool(){},registerCommand(){},on(){}},{homeEnvVar:envName,defaultHome:home});
  const model=(id:string)=>({...cfg.models.find((m:any)=>m.id===id),provider:"omni",baseUrl:cfg.baseUrl,compat:cfg.compat});
  const user={role:"user" as const,content:"Use the synthetic lookup tool",timestamp:0};
  const tool={name:"lookup",description:"Synthetic lookup",parameters:{type:"object" as const,properties:{name:{type:"string"}},required:["name"],additionalProperties:false}};
  async function run(id:string,messages:any[],tools:any[]=[]){
    const s=streamSimple(model(id),{messages,tools},{apiKey:cfg.apiKey,maxTokens:64});
    const emitted:string[]=[];for await(const e of s)emitted.push(e.type);
    return {result:await s.result(),emitted};
  }
  assert.equal(model("fixture-response").api,"openai-responses");
  assert.equal(model("fixture-chat").api,"openai-completions");
  const first=await run("fixture-response",[user],[tool]);
  assert.equal(first.result.stopReason,"toolUse");
  assert(first.emitted.includes("text_delta"));assert(first.emitted.includes("toolcall_delta"));assert(first.emitted.includes("toolcall_end"));assert(first.emitted.includes("done"));
  const block=first.result.content.find((b:any)=>b.type==="text");assert.equal(block?.text,"checking");
  const call=first.result.content.find((b:any)=>b.type==="toolCall");assert(call);assert.deepEqual(call.arguments,{name:"fixture"});
  assert.equal(first.result.usage.totalTokens,12);assert.equal(first.result.usage.input,6);assert.equal(first.result.usage.cacheRead,2);assert.equal(first.result.usage.output,4);
  assert.equal(calls.at(-1).path,"/v1/responses");assert.equal(calls.at(-1).auth,"Bearer synthetic-sdk-key");assert.equal(calls.at(-1).body.stream,true);assert.equal(calls.at(-1).body.tools[0].name,"lookup");
  const second=await run("fixture-response",[user,first.result,{role:"toolResult",toolCallId:call.id,toolName:call.name,content:[{type:"text",text:"fixture-ok"}],isError:false,timestamp:0}],[tool]);
  assert.equal(second.result.stopReason,"stop");assert.equal(second.result.content.find((b:any)=>b.type==="text")?.text,"done");
  assert(calls.at(-1).body.input.some((i:any)=>i.type==="function_call_output"&&i.call_id==="call_fixture"));
  const error=await run("fixture-error",[user]);assert.equal(error.result.stopReason,"error");assert(error.emitted.includes("error"));assert.match(error.result.errorMessage??"",/synthetic upstream error/);
  const chat=await run("fixture-chat",[user]);assert.equal(chat.result.stopReason,"stop");assert.equal(chat.result.content.find((b:any)=>b.type==="text")?.text,"chat-ok");assert.equal(chat.result.usage.totalTokens,12);assert.equal(calls.at(-1).path,"/v1/chat/completions");
  console.log("OMP pinned SDK: PASS Responses SSE text/tool deltas, tool-result follow-up, token usage, HTTP error, ordinary Chat Completions");
} finally {
  server.closeAllConnections();if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(prev===undefined)delete process.env[envName];else process.env[envName]=prev;
  rmSync(home,{recursive:true,force:true});
}
