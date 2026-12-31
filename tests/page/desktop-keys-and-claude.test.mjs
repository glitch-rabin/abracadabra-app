// Two parts of Connections, in the real page:
// - Keys for every agent: a connected key account has one switch, "Agents can read through this account".
// - The Connect button through Claude: a service with its own connector connects without a Terminal window.
// A stand-in Claude and a seeded account: no key, no sign-in and no outside service is involved.
// SHOTS_DIR=<folder> keeps the two pictures the hidden window takes.
import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {privateStore} from "../../server/integrations/service.mjs";
import {startServer,fakeAgent} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";

let s,p;
before(async()=>{
  needsTheTool();
  s=await startServer({agents:dir=>[fakeAgent("claude",path.join(dir,"claude-log.jsonl"),{online:true,program:"claude"})]});
  p=(await s.post("/api/projects",{name:"Kettle launch"})).body;
  privateStore(s.home).set(p.id+"|api|hubspot",{bindingId:"hub",report:{label:"Portal 42",details:[]},public:{},syncedAt:new Date().toISOString()});
});
after(async()=>s?.stop());

async function page(name,flow,read,open=4200){
  async function run(flow){
    const wait=async(selector,text)=>{
      window.step=text||selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(el=>!el.disabled&&el.getClientRects().length&&(!text||el.textContent.trim()===text));
        if(node)return node;
        await new Promise(r=>setTimeout(r,30));
      }
    };
    try{await flow(wait);window.step="done"}catch(e){window.step=String(e)}
  }
  const had=new Set(fs.readdirSync(s.dir));
  const view=await watchPage(s.base+"/?tab=studio&settings=connections&project="+p.id,{dir:s.dir,open,
    first:"void ("+run+")("+flow+")",read:"({step:window.step,"+read+"})"});
  const shot=fs.readdirSync(s.dir).find(file=>!had.has(file) && /^page-.*\.png$/.test(file));
  if(shot && process.env.SHOTS_DIR){
    fs.mkdirSync(process.env.SHOTS_DIR,{recursive:true});
    fs.copyFileSync(path.join(s.dir,shot),path.join(process.env.SHOTS_DIR,name+".png"));
  }
  return view;
}
const providers=async()=>(await (await fetch(s.base+"/api/integrations/"+p.id,{headers:{Cookie:s.pass}})).json());

test("A connected key account is closed to agents until you switch it on in its own sheet",async()=>{
  assert.deepEqual((({agentApi,agents})=>({agentApi,agents}))((await providers()).providers.find(row=>row.id==="hubspot")),{agentApi:true,agents:false});
  const view=await page("keys-switch",async wait=>{
    (await wait('.ct-row[data-id="hubspot"]')).click();
    const box=await wait(".ct-agents input");
    window.before=box.checked;
    window.words=document.querySelector(".ct-agents").innerText.replace(/\s+/g," ").trim();
    box.click();
    for(;;){
      const now=document.querySelector(".ct-agents input");
      if(now && now!==box && now.checked)break;
      await new Promise(r=>setTimeout(r,30));
    }
    window.after=document.querySelector(".ct-agents input").checked;
    window.status=document.querySelector(".ct-status .ct-ready")?.textContent;
  },"before:window.before,after:window.after,words:window.words,status:window.status");
  assert.deepEqual(view,{step:"done",before:false,after:true,status:"Connected",
    words:"Agents can read through this account All agents in this project can read reports and contact records from HubSpot. Results can enter chat. Your key stays on this Mac."});
  assert.equal((await providers()).providers.find(row=>row.id==="hubspot").agents,true);
});

test("A service with its own connector connects through Claude, and explains the scope before registration",async()=>{
  const row=(await providers()).routes.find(route=>route.id==="agent-notion");
  assert.deepEqual(row.through,[{program:"claude",name:"Claude",url:"https://mcp.notion.com/mcp",registered:false}]);
  const view=await page("connect-through-claude",async wait=>{
    // A service that only has its own connector says "Connect" on its row.
    const only=await wait('.ct-row[data-id="granola"]');
    window.word=[...only.querySelectorAll("span")].at(-1).textContent.trim();
    // Notion also takes a key, so its row first asks which way: its key, or an agent.
    (await wait('.ct-row[data-id="notion"]')).click();
    const way=await wait(".ct-method[aria-label='Use via agent']");
    window.hint=way.querySelector("small").textContent;
    way.click();
    const go=await wait(".ct-detail button","Connect through Claude");
    window.main=go.classList.contains("ct-primary");
    window.help=document.querySelector(".ct-detail").innerText.includes("Connect through Claude using your browser");
    go.click();
    for(;;){
      if(/through Claude\?$/.test(document.querySelector("#ct-title")?.textContent||""))break;
      await new Promise(r=>setTimeout(r,30));
    }
    window.title=document.querySelector("#ct-title").textContent;
    window.address=document.querySelector(".ct-detail code")?.textContent;
    window.note=document.querySelector(".ct-detail").innerText.includes("all projects on this Mac");
    window.buttons=[...document.querySelectorAll(".ct-detail .ct-actions button")].map(el=>el.textContent.trim());
  },"word:window.word,hint:window.hint,main:window.main,help:window.help,title:window.title,address:window.address,note:window.note,buttons:window.buttons");
  assert.deepEqual(view,{step:"done",word:"Connect",hint:"Connect through Claude · Browser sign-in",main:true,help:true,
    title:"Connect Notion through Claude?",address:"https://mcp.notion.com/mcp",note:true,buttons:["Back","Connect"]});
  // In a check's own profile nothing is registered and no browser opens: the click is refused in plain words.
  const refused=await s.post("/api/integrations/"+p.id,{id:"agent-notion",action:"connect-claude",values:{registered:false}});
  assert.equal(refused.status,503);
  assert.match(refused.body.error,/disabled in this profile/);
});

test("a failed revocation rechecks access and never shows a false off switch",async()=>{
  privateStore(s.home).set(p.id+"|api|hubspot",{bindingId:"hub",agents:true,report:{label:"Portal 42",details:[]},public:{}});
  const view=await page("grant-failed",async wait=>{
    const original=window.fetch;
    window.attempts=0;
    window.fetch=async(url,options)=>{
      if(String(url).includes("/api/integrations/") && options?.body && JSON.parse(options.body).action==="agent-access"){
        window.attempts++;
        return Response.json({error:"Unable to save"},{status:503});
      }
      return original(url,options);
    };
    (await wait('.ct-row[data-id="hubspot"]')).click();
    (await wait(".ct-agents input")).click();
    await wait(".ct-warning","Agent access is still on.");
    (await wait(".ct-detail button","Review connection")).click();
    window.checked=(await wait(".ct-agents input")).checked;
  },"attempts:window.attempts,checked:window.checked");
  assert.deepEqual(view,{step:"done",attempts:1,checked:true});
});
