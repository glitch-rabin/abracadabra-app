import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, png } from "./helpers.mjs";
import { rejectedCodexModel, codexCatalog } from "../codex-models.mjs";

const old = "gpt-6.3-astra", saved = "gpt-6.2-astra", first = "gpt-6.2-sol";
const rejection = "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account.";
const warning = "Warning: Model metadata for `gpt-6.3-astra` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.";
const diagnostic = warning + "\n\n" + rejection;
const catalog = first+"[low],"+first+"[high],"+saved+"[low],"+saved+"[ultra]";

async function desk(t, opts = {}) {
  const s = await startServer({ agents: dir => {
    const agent = fakeAgent("codex", path.join(dir, "codex.jsonl"), {
      models: "option", modelList: old+"=6.3 Astra,"+first+"=6.2 Sol,"+saved+"=6.2 Astra",
      model: saved, levels: "low,medium,high,ultra", effort: "ultra", keeps: "resume",
      ...opts
    });
    agent.env.FAKE_AGENT_CATALOG = opts.says ? old+"[low],"+catalog : catalog;
    return [agent];
  } });
  t.after(() => s.stop());
  const prompts = () => s.lines(path.join(s.dir,"codex.jsonl")).filter(l=>l.prompt);
  const messages = async () => (await s.get("/api/rooms/"+s.room+"/messages")).body;
  const room = async () => (await s.get("/api/state")).body.rooms.find(r=>r.id===s.room);
  const pick = (model, more = {}) => s.post("/api/rooms/"+s.room,{picks:{codex:{model,...more}}});
  const ask = (text = "Question") => s.post("/api/rooms/"+s.room+"/messages",{text,to:["codex"]});
  const waitNote = async () => {
    for(let i=0;i<120;i++) {
      const note = (await messages()).find(m=>m.modelUnavailable);
      if(note) return note;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    assert.fail("Missing Codex recovery note");
  };
  return {s, pick, prompts, room, messages, ask, waitNote};
}

test("an injected thread model stays separate from the offered model/effort pairs", async t => {
  const {s,prompts} = await desk(t);
  const {body} = await s.get("/api/agents/codex/models?fresh=1");
  assert.deepEqual(body.models.map(m=>m.id),[first,saved]);
  assert.equal(body.current,saved);
  assert.equal(body.own,first);
  assert.equal((await s.post("/api/agents/codex/model",{model:old})).status,400);
  assert.equal(prompts().length,0);
});

test("new, resumed and Auto sessions explicitly switch away from a stale current model", async t => {
  const {s,pick,prompts,ask}=await desk(t);
  await ask("First");
  assert.equal((await s.answerFrom(s.room,"codex")).model,"6.2 Astra");
  await s.restart();
  await ask("Second");
  await s.answerFrom(s.room,"codex",1);
  await pick("auto",{effort:"high"});
  await ask("Third");
  await s.answerFrom(s.room,"codex",2);
  assert.equal(prompts()[1].session,prompts()[0].session);
  assert.deepEqual(prompts().map(p=>[p.model,p.effort]),[[saved,"ultra"],[saved,"ultra"],[first,"high"]]);
});

test("absent global choice uses an offered model, including when the configured model is unavailable", async t => {
  const {s,prompts,ask} = await desk(t,{model:old});
  await ask();
  await s.answerFrom(s.room,"codex");
  assert.equal(prompts()[0].model,first);
  assert.equal((await s.get("/api/state")).body.agents[0].model,first);
});

test("a stale explicit choice stops before dispatch, keeping effort and original question for one manual retry", async t => {
  const {s,room,ask,waitNote,pick,prompts,messages}=await desk(t);
  await pick(old,{effort:"low",settings:{fast:"off"}});
  await ask("Only answer this question");
  const note=await waitNote();
  assert.equal(note.round,(await messages())[0].id);
  assert.equal(note.modelUnavailable,old);
  assert.equal(prompts().length,0);
  assert.deepEqual((await room()).picks.codex,{effort:"low",settings:{fast:"off"}});
  await s.post("/api/rooms/"+s.room+"/call",{message:note.round,agents:["codex"]});
  await s.answerFrom(s.room,"codex");
  assert.deepEqual(prompts().map(p=>[p.model,p.effort]),[[saved,"low"]]);
  assert.match(prompts()[0].prompt[0].text,/Only answer this question/);
});

test("Codex provider errors streamed as text never become answers or trigger an automatic retry", async t => {
  const {s,room,ask,waitNote,pick,prompts,messages}=await desk(t,{says:diagnostic});
  await pick(old);
  await ask();
  const note=await waitNote();
  assert.equal(note.agent,"codex");
  assert.equal(note.kind,"note");
  assert.equal(note.modelUnavailable,old);
  assert.equal((await room()).answers,0);
  assert.equal((await messages()).filter(m=>m.from==="codex").length,0);
  assert.equal((await s.get("/api/agents/codex/models")).body.models.some(m=>m.id===old),false);
  assert.equal(prompts().length,1);
});

test("previous attempts become notes on read without changing the original file, reply count, or next model context", async t => {
  const {s,pick,room,prompts,messages}=await desk(t);
  await pick(old,{effort:"medium"});
  const file=path.join(s.home,"rooms",s.room,"log.jsonl");
  const entries=[{from:"you",id:"q",text:"Test request",to:["codex"]},...[1,2,3,4].map(i=>({from:"codex",id:"a"+i,by:"you",round:"q",model:"6.3 Astra",text:diagnostic}))];
  fs.appendFileSync(file,entries.map(m=>JSON.stringify({room:s.room,kind:"msg",ts:new Date().toISOString(), ...m})+"\n").join(""));
  const before=fs.readFileSync(file,"utf8");
  await s.restart();
  assert.equal((await messages()).filter(m=>m.modelUnavailable===old && m.round==="q").length,4);
  assert.equal((await room()).answers,0);
  assert.deepEqual((await room()).picks.codex,{effort:"medium"});
  assert.equal(fs.readFileSync(file,"utf8"),before);
  assert.equal((await s.post("/api/rooms/"+s.room+"/pick",{message:"a1"})).status,404);
  await s.post("/api/rooms/"+s.room+"/call",{message:"q",agents:["codex"]});
  await s.answerFrom(s.room,"codex");
  assert.deepEqual(prompts().map(p=>[p.model,p.effort]),[[saved,"medium"]]);
  assert.doesNotMatch(prompts()[0].prompt[0].text,/Model metadata|is not supported|can’t use/);
  await s.restart();
  assert.deepEqual((await room()).picks.codex,{effort:"medium"});
});

test("retry in a resumed session includes the whole original request and its picture",async t=>{
  const {s,prompts,ask}=await desk(t);
  await ask("Begin");
  await s.answerFrom(s.room,"codex");
  const picture=(await s.upload(s.room,"reference.png",png())).body;
  const file=path.join(s.home,"rooms",s.room,"log.jsonl");
  const entries=[
    {id:"long",kind:"msg",from:"you",text:"long ".repeat(400)+"last words",attached:[picture]},
    {id:"old",kind:"msg",from:"codex",by:"you",text:diagnostic,round:"long"},
  ];
  fs.appendFileSync(file,entries.map(m=>JSON.stringify({room:s.room,ts:new Date().toISOString(),...m})+"\n").join(""));
  const places=path.join(s.home,"places.json");
  const data=JSON.parse(fs.readFileSync(places,"utf8"));
  data.codex[s.room].seen=4;
  fs.writeFileSync(places,JSON.stringify(data));
  await s.restart();
  await s.post("/api/rooms/"+s.room+"/call",{message:"long",agents:["codex"]});
  await s.answerFrom(s.room,"codex",1);
  assert.equal(prompts()[1].session,prompts()[0].session);
  assert.match(prompts()[1].prompt[0].text,/last words/);
  assert.equal(prompts()[1].prompt[1]?.type,"image");
});

test("ordinary answers, other models, and older adapters remain intact",()=>{
  assert.equal(rejectedCodexModel(diagnostic),old);
  assert.equal(rejectedCodexModel(rejection),old);
  for(const text of [warning,"Explanation\n"+diagnostic,diagnostic+" Here’s why.",warning.replace(old,saved)+"\n"+rejection]) assert.equal(rejectedCodexModel(text),"");
  const offers={via:"option",current:old,list:[{id:old},{id:saved}]};
  assert.equal(codexCatalog(offers,{}),offers);
  assert.deepEqual(codexCatalog(offers,{models:{availableModels:[]}}).list,[]);
  assert.equal(codexCatalog(offers,{models:{availableModels:[{modelId:old+"[low]"}]}}).current,old);
});
