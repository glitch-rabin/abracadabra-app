import test from "node:test";
import assert from "node:assert/strict";
import {startServer} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage} from "./window.mjs";

// Exercise real desktop controls against a disposable server. The chosen slot is
// tomorrow, so this test never invokes a script or accesses a provider.
async function exercise(phase,weekday) {
  const state=window.scheduleCheck={};
  const q=selector=>document.querySelector(selector);
  const action=name=>'[data-schedule-action="'+name+'"]';
  const prefix='[data-tool="weekly-pulse"] ';
  const dialog=".draft-schedule";
  async function wait(selector,visible=true) {
    state.at=selector;
    for(;;){
      const node=q(selector);
      if(visible?node&&!node.disabled:!node) return node;
      await new Promise(done=>setTimeout(done,15));
    }
  }
  async function click(selector){(await wait(selector)).click();}
  function type(selector,value) {
    const node=q(selector);
    node.value=value;
    node.dispatchEvent(new Event("input",{bubbles:true}));
    node.dispatchEvent(new Event("change",{bubbles:true}));
  }
  const open=async()=>{
    await click(prefix+"[data-tool-schedule]");
    await wait(dialog);
  };
  const finish=async name=>{
    await click(action(name));
    await wait(dialog,false);
  };
  await click("#tools-open");
  await click(prefix+".tool-meta");
  if(phase==="new"){
    await click(prefix+"[data-tool-schedule]");
    await wait(prefix+"[data-tool-approve]");
    state.beforeReview=!!q(dialog);
    await click(prefix+"[data-tool-approve]");
    await wait(prefix+"[data-tool-input=campaign]");
    await open();
    state.missingOption=q(action("save")).disabled;
    await finish("close");
  }
  if(phase==="changed"){
    await open();
    state.noApproval=!q(action("save")) && !q(dialog+" details");
    state.noLeak=!q(dialog).textContent.includes("Campaign A");
    await finish("inspect");
    await click(prefix+"[data-tool-approve]");
    await wait(prefix+"[data-tool-input=campaign]");
  }
  type(prefix+"[data-tool-input=campaign]",phase==="new"?"Campaign A":"Campaign B");
  type(prefix+"[data-tool-input=region]",phase==="new"?"US":"DE");
  await open();
  state.noOverflow=q(dialog).scrollWidth<=q(dialog).clientWidth+1;
  if(phase==="new"){
    type(dialog+" select",String(weekday));
    type(dialog+" input[type=time]","");
    state.invalidTime=q(action("save")).disabled;
    type(dialog+" input[type=time]","13:45");
    await finish("save");
  } else if(phase==="resume"){
    state.prior=q(dialog+" details").textContent.includes("Campaign A");
    state.exactTime=q(dialog+" input[type=time]").value;
    state.day=q(dialog+" select").value;
    type(dialog+" input[type=time]","15:05");
    await finish("save");
    await open();
    await finish("pause");
    await open();
    state.paused=!!q('[data-schedule-status="paused"]');
    state.resume=q(action("save")).textContent;
    await finish("save");
  } else if(phase==="changed"){
    state.explicit=!q(action("save")) && !!q(action("replace"));
    state.staleInputs=q(dialog).textContent.includes("Campaign A");
    await click(action("replace"));
    await finish("save");
    await open();
    await click(action("remove"));
    await click(action("back"));
    state.stillOpen=q(dialog).open;
    await click(action("remove"));
    await finish("confirm-remove");
  }
  state.at="done";
}

test("Weekly draft reviews access, preserves inputs across restart, pauses, resumes and removes after a version change",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.get("/api/state")).body.rooms[0].project;
  const day=(new Date().getDay()+1)%7;
  const definition={project,name:"Weekly pulse",inputs:[
    {id:"campaign",type:"text",label:"Campaign"},
    {id:"region",type:"select",label:"Region",options:["US","DE"]},
  ]};
  const create=async code=>{
    const result=await s.post("/api/tools",{...definition,code});
    assert.equal(result.status,200);
    return result.body.tool;
  };
  let current=await create('console.log("first")');
  async function read(){
    const result=await s.post("/api/draft-schedules/"+project,{id:current.id,version:current.version,action:"read"});
    assert.equal(result.status,200);
    return result.body.schedule;
  }
  async function check(phase){
    const seen=await watchPage(s.base+"/#"+s.room,{
      dir:s.dir,open:3600,first:"void ("+exercise+")("+JSON.stringify(phase)+","+day+")",
      read:"window.scheduleCheck",size:"1050x748",
    });
    assert.equal(seen.at,"done",JSON.stringify(seen));
    assert.equal(seen.noOverflow,true);
    return seen;
  }
  const initial=await check("new");
  assert.equal(initial.beforeReview,false);
  assert.equal(initial.invalidTime,true);
  assert.equal(initial.missingOption,true);
  assert.deepEqual((await read()).inputs,{campaign:"Campaign A",region:"US"});
  await s.restart();
  const resumed=await check("resume");
  assert.equal(resumed.prior,true);
  assert.equal(resumed.exactTime,"13:45");
  assert.equal(resumed.day,String(day));
  assert.equal(resumed.paused,true);
  assert.equal(resumed.resume,"Resume schedule");
  const saved=await read();
  assert.equal(saved.enabled,true);
  assert.equal(saved.time,"15:05");
  assert.deepEqual(saved.inputs,{campaign:"Campaign A",region:"US"});
  current=await create('console.log("revised")');
  assert.equal((await read()).needsReview,true);
  assert.equal((await read()).inputs,undefined);
  const changed=await check("changed");
  assert.equal(changed.noApproval,true);
  assert.equal(changed.noLeak,true);
  assert.equal(changed.staleInputs,false);
  assert.equal(changed.explicit,true);
  assert.equal(changed.stillOpen,true);
  assert.equal(await read(),null);
});

test("Weekly draft rejects oversized replacements and a stale save cannot undo a pause in another window",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.get("/api/state")).body.rooms[0].project;
  const tool=(await s.post("/api/tools",{project,name:"Brief",code:'console.log("brief")',
    inputs:[{id:"campaign",label:"Campaign"}]})).body.tool;
  const base={id:tool.id,version:tool.version};
  const check=(await s.post("/api/tools/inspect",{...base,project})).body;
  const approved=await s.post("/api/tools/approve",{...base,project,current:check.current,access:check.access});
  const approvalId=approved.body.tools.find(row=>row.id===tool.id).approvalId;
  const route="/api/draft-schedules/"+project;
  const saved=await s.post(route,{...base,approvalId,action:"save",day:(new Date().getDay()+1)%7,
    time:"17:00",inputs:{campaign:"Original"}});
  assert.equal(saved.status,200);
  async function concurrent(route,request) {
    const view=window.conflict={};
    const prefix='[data-tool="brief"] ';
    const selector=action=>'[data-schedule-action="'+action+'"]';
    const q=s=>document.querySelector(s);
    async function wait(s){
      view.at=s;
      for(;;){
        const element=q(s);
        if(element&&!element.disabled) return element;
        await new Promise(done=>setTimeout(done,20));
      }
    }
    async function click(s){(await wait(s)).click();}
    async function setup(value){
      const input=await wait(prefix+"[data-tool-input]");
      input.value=value;
      input.dispatchEvent(new Event("input",{bubbles:true}));
      await click(prefix+"[data-tool-schedule]");
      const summary=await wait(".draft-schedule details summary");
      summary.click();
      await click(selector("switch-inputs"));
    }
    await click("#tools-open");
    await click(prefix+".tool-meta");
    await setup("A".repeat(8001));
    view.limit=q(selector("save")).disabled;
    await click(selector("switch-inputs"));
    view.original=q(".draft-schedule details").textContent.includes("Original");
    const pause=await fetch(route,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)});
    view.otherWindow=pause.status;
    await click(selector("save"));
    await wait(selector("close"));
    view.conflict=q(".draft-schedule [role=status]").textContent.includes("schedule changed");
    view.locked=!q(selector("save"));
    await click(selector("close"));
    while(q(".draft-schedule"))await new Promise(done=>setTimeout(done,20));
    await setup("Replacement");
    view.wasPaused=!!q('[data-schedule-status="paused"]');
    await click(selector("save"));
    while(q(".draft-schedule"))await new Promise(done=>setTimeout(done,20));
    view.at="done";
  }
  const pause={...base,action:"pause",rev:saved.body.schedule.rev};
  const results=await watchPage(s.base+"/#"+s.room,{dir:s.dir,open:3100,first:"void ("+concurrent+")("+JSON.stringify(route)+","+JSON.stringify(pause)+")",
    read:"window.conflict",size:"1000x720"});
  assert.deepEqual(results,{at:"done",limit:true,original:true,otherWindow:200,conflict:true,locked:true,wasPaused:true});
  const read=(await s.post(route,{...base,action:"read"})).body.schedule;
  assert.ok(read.enabled);
  assert.deepEqual(read.inputs,{campaign:"Replacement"});
});
