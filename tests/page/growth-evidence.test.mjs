import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {fakeAgent,startServer} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage} from "./window.mjs";
import {reportSource} from "../../web/ui/growth-stream.js";
import {snapshotOf} from "../../web/ui/growth-plan.js";
import {compareRows} from "../../web/ui/report-table.js";
import {accountSeries} from "../../web/ui/growth-connected.js";

test("Local activity is opt-in, pending connections stay discoverable and removed sources never alias another account",()=>{
  const activity={id:"activity"},a={id:"a"},b={id:"b"};
  assert.equal(reportSource({activity},"auto").choice,undefined);
  assert.equal(reportSource({activity,pending:[b]},"auto").choice,b);
  assert.equal(reportSource({activity,reports:[a,b]},"auto","api-b").choice,b);
  assert.equal(reportSource({activity,reports:[a]},"api-b").missing,true);
  assert.equal(reportSource({activity,reports:[a]},"activity").choice,activity);
});

test("Campaign rates use totals for only the current date slice",()=>{
  const report={currency:"USD",metrics:{clicks:"Clicks",impressions:"Impressions",spend:"Spend"},
    from:"2026-10-01",to:"2026-10-03",days:[
    {date:"2026-10-01",impressions:4000,clicks:50,spend:50},
    {date:"2026-10-02",impressions:90,clicks:5,spend:10},
    {date:"2026-10-03",impressions:10,clicks:5,spend:15}]};
  const rows=accountSeries({report}).events({key:"spend",days:2,period:"Last two days"});
  assert.equal(rows.find(x=>x.title==="Click-through rate").detail,"10.00%");
  assert.match(rows.find(x=>x.title==="Cost per click").detail,/2[.,]50/);
});

test("Only observed fields can enter an experiment, including zeros",()=>{
  const report={metrics:{rank:"Rank",count:"Citations"},dimension:{key:"page",label:"Page"}};
  const row={page:"example.test",rank:null,count:0};
  assert.equal(snapshotOf({report},row,"rank"),null);
  assert.equal(snapshotOf({report},row,"count").value,0);
  const diff=compareRows(report,["count","rank"],[row,{rank:1,count:6}]);
  assert.match(diff,/Citations -6/);
  assert.doesNotMatch(diff,/Rank/);
});

test("Save a query preset and carry one reported observation into an experiment and an unsent Studio brief",async t=>{
  needsTheTool();
  const s=await startServer({agents:dir=>[fakeAgent("claude",path.join(dir,"agent.jsonl"))]});
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Coast"})).body.id;
  async function exercise(){
    const wait=async(selector,label)=>{
      window.step=selector+" "+(label||"");
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(node=>
          !node.disabled && node.getClientRects().length && (!label||node.textContent.trim()===label));
        if(node)return node;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
    };
    const fill=async(selector,value)=>{
      const node=await wait(selector);
      node.value=value;node.dispatchEvent(new Event("input",{bubbles:true}));
    };
    const call=window.fetch;
    window.fetch=async(url,options)=>{
      if(!String(url).includes("/api/growth-data/"))return call(url,options);
      const base=await (await call(url,options)).json();
      return Response.json({...base,reports:[{id:"promptwatch",name:"Promptwatch",label:"Coast",
        reportSpec:{maxDays:92,limits:[5,10],datasets:[{id:"citations",title:"Most cited pages",kind:"list"}]},
        config:{dataset:"citations",limit:10,days:28,view:"table"},syncedAt:"2026-12-14T12:00:00Z",
        report:{from:"2026-12-01",to:"2026-12-13",title:"Most cited pages",
          dimension:{key:"page",label:"Page"},metrics:{count:"Citations"},
          rows:[{page:"coast.test",count:0},{page:"industry.test",count:22}]}}]});
    };
    try{
      (await wait("#work-new")).click();
      await fill("#work-title","Check organic visibility");
      await fill("#work-body","Keep the original request.");
      (await wait("#work-create")).click();
      const work=await wait(".pi-work[data-state=active]");
      if(!work.open)work.querySelector("summary").click();
      (await wait("[data-work-action=open-work]")).click();
      await wait(".work-chat-review");
      (await wait("#side-tabs button","Growth")).click();
      (await wait(".rt-only")).click();
      (await wait(".rt-destination")).selectedIndex=1;
      (await wait(".rt-ask button")).click();
      window.chat=(await wait("#input")).value;
      (await wait("#side-tabs button","Growth")).click();
      (await wait(".gf-edit")).click();
      (await wait(".rb-presets summary")).click();
      await fill(".rb-presets input","Weekly");
      (await wait(".rb-presets button","Save preset")).click();
      window.preset=(await wait(".rb-presets select")).value;
      (await wait(".rb-form button","Cancel")).click();
      (await wait(".rt-only")).click();
      (await wait(".rt-view button","Use as baseline")).click();
      await fill(".gr-plan textarea","Test one shorter headline");
      await fill(".gr-plan input[type=text]","Aim for 5 citations next week");
      (await wait(".gr-plan button","Save experiment")).click();
      (await wait(".gr-plan-record summary")).click();
      window.saved=(await wait(".gr-plan-record")).textContent;
      (await wait(".gr-plan button","Draft in Studio")).click();
      window.brief=(await wait("#make-input")).value;
      window.step="done";
    }catch(e){window.step+=" / "+e.message}
  }
  const view=await watchPage(s.base+"/?tab=inbox&project="+encodeURIComponent(project),{
    dir:s.dir,open:4900,first:"void ("+exercise+")()",
    read:"({step:window.step,preset:window.preset,saved:window.saved,brief:window.brief,chat:window.chat})"
  });
  assert.equal(view.step,"done");
  assert.match(view.chat,/Keep the original request\.[\s\S]*coast\.test/);
  assert.doesNotMatch(view.chat,/industry\.test/);
  assert.equal(view.preset,"Weekly");
  assert.match(view.saved,/coast\.test.*Citations · 0/);
  assert.doesNotMatch(view.saved,/industry\.test/);
  assert.equal(view.brief,"Test one shorter headline");
  assert.equal((await s.get("/api/state")).body.turns.length,0);
});
