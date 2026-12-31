import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {fakeAgent,startServer} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage} from "./window.mjs";

test("Growth builds, edits and sends only a selection to a new unsent native project chat",async t=>{
  needsTheTool();
  let log;
  const s=await startServer({agents:dir=>{
    log=path.join(dir,"agent.jsonl");
    return [fakeAgent("claude",log)];
  }});
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Example report"})).body.id;
  async function exercise(){
    const wait=async(selector,match=()=>true)=>{
      window.step=selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(node=>
          !node.disabled && node.getClientRects().length && match(node));
        if(node)return node;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
    };
    const click=async(selector,label)=>(await wait(selector,n=>!label||n.textContent.trim()===label)).click();
    const choose=async(label,value)=>{
      const control=await wait('select[aria-label="'+label+'"]',n=>[...n.options].some(o=>o.value===value));
      control.value=value;
      control.dispatchEvent(new Event("change",{bubbles:true}));
    };
    const call=window.fetch;
    window.queries=[];
    window.actions=[];
    const choice={id:"promptwatch",bindingId:"demo-binding",label:"Example",name:"Promptwatch",asset:"promptwatch.png",
      reportSpec:{maxDays:92,filters:true,limits:[5,10,20,50],datasets:[
        {id:"visibility",title:"Visibility over time",kind:"series"},
        {id:"citations",title:"Most cited pages",kind:"list"}]}};
    window.fetch=async (url,options)=>{
      if(String(url).includes("/api/growth-data/")){
        const base=await (await call(url,options)).json();
        return Response.json({...base,reports:choice.report?[choice]:[],pending:choice.report?[]:[choice]});
      }
      if(!String(url).includes("/api/integrations/") || !options?.body)return call(url,options);
      const {action,values,bindingId}=JSON.parse(options.body);
      window.actions.push({action,bindingId,project:String(url).split("/").pop()});
      if(action==="refresh"){
        if(!choice.problem){
          choice.problem="Refresh unavailable";
          return Response.json({error:choice.problem},{status:502});
        }
        delete choice.problem;
        choice.report.days.at(-1).visibility=0;
        return Response.json({ok:true});
      }
      if(action==="report-options") return Response.json({monitors:[{label:"US",id:"00000000-1111-2222-3333-444444444444",models:["example-model"]}]});
      if(action!=="build-report")return Response.json({error:"Wrong action"},{status:400});
      window.queries.push(values.config);
      if(window.queries.length===1)return Response.json({error:"Report is unavailable."},{status:422});
      choice.config=values.config;
      choice.syncedAt="2026-04-11T12:15:12Z";
      choice.report={from:"2026-04-04",to:"2026-04-10",...(choice.config.dataset==="visibility"?
        {metrics:{visibility:"Visibility score"},days:[{date:"2026-04-04",visibility:0},{date:"2026-04-10",visibility:62}]}:
        {title:"Most cited pages",dimension:{key:"page",label:"Page"},metrics:{count:"Citations",averageRank:"Average rank"},
          rows:[{page:"example.test/one",count:13,averageRank:null},{page:"example.test/two",count:0,averageRank:7}]})};
      return Response.json({ok:true});
    };
    try{
      await click("#side-tabs button","Growth");
      await click(".gr-nav","Visibility");
      await click('[data-source="promptwatch"] button',"Build report");
      await choose("Reporting period","7");
      await click(".rb-filters summary");
      await choose("Model","example-model");
      await click(".rb-form button[type=submit]");
      await wait(".rb-error",n=>n.textContent.includes("connection is saved"));
      await click(".gr-nav","Visibility");
      await wait('[data-source="promptwatch"] .gx-copy',n=>n.textContent.includes("First sync failed"));
      await click('[data-source="promptwatch"] button',"Build report");
      await wait(".rb-error",n=>n.textContent.includes("Report is unavailable."));
      await click(".rb-form button[type=submit]");
      await wait(".gf-canvas");
      await click(".gf-sync");
      await wait(".gf-sync-line[data-warning]",n=>n.textContent.includes("Refresh unavailable"));
      await click(".gr-nav","Visibility");
      await wait(".gx-value strong",n=>n.textContent==="62 / 100");
      await click('[data-source="promptwatch"] button',"Retry sync");
      await wait(".gx-value strong",n=>n.textContent==="0 / 100");
      await click(".gx-value");
      await click(".gf-toggle","Table");
      await wait(".rt-view");
      await click(".gf-edit");
      await choose("Dataset","citations");
      await choose("Rows","5");
      await click(".rb-form button[type=submit]");
      await wait(".rt-view tbody tr",n=>n.textContent.includes("example.test"));
      await click('.rt-columns label:last-child input');
      await click('.rt-view tbody tr:first-child input');
      const question=await wait(".rt-question");
      question.value="What should we investigate?";
      await click(".rt-ask button");
      const draft=await wait("#input",n=>n.value.includes("What should we investigate?"));
      window.text=draft.value;
      window.destination=location.hash.slice(1);
      window.step="ready";
    }catch(e){window.step+=" / "+e.message}
  }
  const view=await watchPage(s.base+"/?tab=inbox&project="+encodeURIComponent(project),{
    dir:s.dir,open:5000,first:"void ("+exercise+")()",
    read:"({step:window.step,text:window.text,queries:window.queries,destination:window.destination,actions:window.actions})"
  });
  assert.equal(view.step,"ready");
  assert.ok(view.actions.some(row=>row.action==="report-options"));
  assert.equal(view.actions.filter(row=>row.action==="refresh").length,2);
  for(const row of view.actions){
    assert.equal(row.bindingId,"demo-binding",row.action);
    assert.equal(row.project,project,row.action);
  }
  const series={dataset:"visibility",view:"chart",days:7,model:"example-model"};
  assert.deepEqual(view.queries,[series,series,{...series,view:"table",dataset:"citations",limit:5}]);
  assert.match(view.text,/example\.test\/two/);
  assert.doesNotMatch(view.text,/example\.test\/one|Average rank/);
  const {rooms,turns}=(await s.get("/api/state")).body;
  assert.equal(rooms.find(room=>room.id===view.destination)?.project,project);
  assert.equal(turns.length,0);
  assert.deepEqual(s.prompts(log),[]);
});

test("Experiments opens saved connections without reconnecting, including an empty report, and keeps the brief",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.post("/api/projects",{name:"Pilot"})).body.id;
  async function exercise(){
    const wait=async(selector,label)=>{
      window.step=label || selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(el=>
          !el.disabled && el.getClientRects().length && (!label || el.textContent.trim()===label));
        if(node)return node;
        await new Promise(r=>setTimeout(r,25));
      }
    };
    const click=async(selector,label)=>(await wait(selector,label)).click();
    const read=window.fetch;
    let replaced=false;
    window.actions=[];
    window.fetch=async(url,options)=>{
      if(String(url).includes("/api/growth-data/")){
        const base=await (await read(url,options)).json();
        return Response.json({...base,
          pending:[{id:"promptwatch",name:"Promptwatch",label:replaced?"Pilot replacement":"Pilot AI",bindingId:replaced?"fixture-c":"fixture-a",
            reportSpec:{maxDays:92,datasets:[{id:"visibility",title:"Visibility",kind:"series"}]}}],
          reports:[{id:"analytics",name:"Google Analytics 4",label:"Pilot site",bindingId:"fixture-b",
            syncedAt:"2026-12-14T00:00:00Z",reportSpec:{maxDays:28,datasets:[{id:"daily",title:"Daily",kind:"series"}]},
            report:{from:"2026-12-08",to:"2026-12-13",metrics:{sessions:"Sessions"},days:[]}}]});
      }
      if(String(url).includes("/api/integrations/") && options?.body){
        const {action,bindingId}=JSON.parse(options.body);
        window.actions.push({action,bindingId});
        replaced=true;
        return Response.json({error:"This connection changed. Reopen it to check the current account before trying again."},{status:409});
      }
      return read(url,options);
    };
    try{
      await click("#side-tabs button","Growth");
      await click(".gr-nav","Experiments");
      const draft=await wait(".gr-plan textarea");
      draft.value="Keep this creative brief.";
      draft.dispatchEvent(new Event("input",{bubbles:true}));
      await click(".gr-plan button","Build report");
      await wait(".rb-heading strong","Promptwatch");
      await wait(".rb-form button","Manage connection");
      await click(".rb-form button[type=submit]");
      await wait(".rb-heading span","Pilot replacement");
      await click(".gr-nav","Experiments");
      const select=await wait('select[aria-label="Connected source"]');
      select.value="analytics";
      select.dispatchEvent(new Event("change",{bubbles:true}));
      await click(".gr-plan button","Edit report");
      await wait(".rb-heading strong","Google Analytics 4");
      await click(".gr-nav","Performance");
      await click('[data-source="analytics"] button',"Edit report");
      await wait(".rb-heading strong","Google Analytics 4");
      await click(".gr-nav","Experiments");
      window.brief=(await wait(".gr-plan textarea")).value;
      window.step="done";
    }catch(e){window.step+=" / "+e.message}
  }
  const view=await watchPage(s.base+"/?tab=inbox&project="+encodeURIComponent(project),{
    dir:s.dir,open:4200,first:"void ("+exercise+")()",
    read:"({step:window.step,brief:window.brief,actions:window.actions})"
  });
  assert.deepEqual(view,{step:"done",brief:"Keep this creative brief.",
    actions:[{action:"build-report",bindingId:"fixture-a"}]});
});
