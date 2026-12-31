import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {root,startServer,fakeAgent} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage,hasClassic} from "./window.mjs";

async function fixture(t) {
  needsTheTool();
  const env={};
  const s=await startServer({env,agents:dir=>[fakeAgent("writer",path.join(dir,"writer.log"),{says:"A".repeat(6000)+"UNIQUE-END"})],
    prepare({dir}){
      const dest=env.ABRACADABRA_WEB_DIR=path.join(dir,"web");
      fs.cpSync(path.join(root,"web"),dest,{recursive:true});
      fs.appendFileSync(path.join(dest,"app.js"),"\nwindow.joint={state,openRoom,send,latency,openClassic,proposeTool,setPanel,answerMoreItems,handPrompt,saveComposer,draftKey,currentRoom};\n");
    }});
  t.after(()=>s.stop());
  const room=s.room;
  const project=(await s.get("/api/state")).body.rooms.find(r=>r.id===room).project;
  await s.post("/api/rooms/"+room+"/messages",{text:"Project only material",to:["writer"]});
  await s.answerFrom(room,"writer");
  return {s,project,room};
}
async function exercise(room,work) {
  const data=window.results={};
  const $=selector=>document.querySelector(selector);
  async function wait(step,fn) {
    data.step=step;
    for(;;){
      const x=fn();
      if(x)return x;
      await new Promise(r=>setTimeout(r,20));
    }
  }
  const fill=(node,value)=>{node.value=value;node.dispatchEvent(new Event("input",{bubbles:true}));};
  const button=text=>[...document.querySelectorAll("button")].find(n=>n.textContent.trim()===text);
  const accept=()=>$(".review-sheet[open] footer button:last-child");
  const cancel=()=>$(".review-sheet[open] footer button");
  const area=()=>$(".review-sheet[open] textarea");
  try{
    const api=await wait("chat",()=>window.joint?.state.roomId===room && window.joint.state.messages.some(m=>m.from==="writer") && window.joint);
    const input=$("#input");
    if(work==="context") {
      api.setPanel("brief");
      (await wait("profile",()=>button("Draft about me"))).click();
      data.profileIsolated=!(await wait("about",area)).value.includes("Project only material");
      cancel().click();
      await wait("cancel",()=>!$(".review-sheet"));
      data.cancelClean=!$("#about-area").value;
      button("Draft project brief").click();
      data.brief=(await wait("brief",area)).value.includes("Project only material");
      fill(area(),"Approved brief");
      accept().click();
      await wait("accepted",()=>$("#brief-area")?.value==="Approved brief");
      button("Draft about me").click();
      await wait("global",area);
      fill(area(),"Approved preferences");
      accept().click();
      await wait("saved",()=>$("#about-area")?.value==="Approved preferences");
    }else if(work==="tool"){
      fill(input,"Do not lose this.");
      const first=api.proposeTool("Draft the task.");
      (await wait("cancel",cancel)).click();
      data.cancel=!(await first) && input.value==="Do not lose this.";
      const second=api.proposeTool("Draft the task.");
      (await wait("append",accept)).click();
      data.append=await second;
      api.handPrompt("Studio instructions.");
      data.preserved=input.value==="Do not lose this.\n\nDraft the task.\n\nStudio instructions.";
      data.saved=localStorage.getItem(api.draftKey(api.currentRoom()))===input.value;
      await wait("sheet",()=>!$(".review-sheet"));
      const classic=api.openClassic(); // where there is no old page it only says so, and nothing moves
      if(api.state.classic)(await wait("classic",cancel)).click();
      await classic;
      data.stillHere=location.pathname==="/" && input.value.startsWith("Do not lose");
    }else if(work==="classic"){
      void api.openClassic("connections");
      (await wait("classic",accept)).click();
    }else {
      const answer=api.state.messages.find(m=>m.from==="writer");
      const item=api.answerMoreItems(answer,true).find(i=>i.label==="Draft for Socials");
      const first=item.run();
      data.complete=(await wait("draft",area)).value.endsWith("UNIQUE-END");
      data.blocked=accept().disabled;
      cancel().click();
      await first;
      const second=item.run();
      await wait("retry",area);
      fill(area(),"Reviewed version");
      accept().click();
      await second;
      data.original=answer.text.endsWith("UNIQUE-END");
    }
    data.step="done";
  }catch(e){data.error=String(e);}
}
for(const work of ["context","tool","social",...(hasClassic?["classic"]:[])])test("review sheets in the desktop window – "+work,async t=>{
  const {s,project,room}=await fixture(t);
  const read=work==="classic" ? "({path:location.pathname,project:new URL(location.href).searchParams.get('project'),ready:!!document.getElementById('input')})" : "window.results";
  const result=await watchPage(s.base+"/?tab=chats#"+room,{dir:s.dir,open:3400,
    first:"void ("+exercise+")("+JSON.stringify(room)+","+JSON.stringify(work)+")",read});
  if(work==="classic")return assert.deepEqual(result,{path:"/classic/index.html",project,ready:true});
  assert.equal(result?.step,"done",JSON.stringify(result));
  if(work==="context"){
    assert.deepEqual(result,{step:"done",profileIsolated:true,cancelClean:true,brief:true});
    assert.equal((await s.get("/api/projects/"+project)).body.brief,"Approved brief");
    assert.equal((await s.get("/api/about")).body.text,"Approved preferences");
  }else if(work==="tool"){
    assert.deepEqual(result,{step:"done",cancel:true,append:true,preserved:true,saved:true,stillHere:true});
    assert.equal((await s.get("/api/rooms/"+room+"/messages")).body.filter(m=>m.from==="you").length,1);
  }else{
    assert.deepEqual(result,{step:"done",complete:true,blocked:true,original:true});
    const posts=(await s.get("/api/socials")).body.posts;
    assert.equal(posts.length,1);
    assert.equal(posts[0].text,"Reviewed version");
    assert.equal(posts[0].project,project);
    assert.equal(posts[0].sourceRoom,room);
  }
});

test("a reload after changing projects retains the draft and the answer it refers to", async t=>{
  const {s,room}=await fixture(t);
  const other=await s.newRoom();
  const exercise=async(room,other)=>{
    if(sessionStorage.switched)return;
    while(!window.joint?.state.messages.some(m=>m.from==="writer"))await new Promise(r=>setTimeout(r,25));
    const {state,openRoom}=window.joint;
    const text=document.querySelector("#input");
    text.value="Unsent first draft";
    state.ref=state.messages.find(m=>m.from==="writer").id;
    sessionStorage.expected=state.ref;
    await openRoom(other);
    if(text.value || state.ref)throw Error("Draft leaked to other project");
    text.value="Second draft";
    await openRoom(room);
    if(text.value!=="Unsent first draft" || state.ref!==sessionStorage.expected)throw Error("Lost draft");
    sessionStorage.switched="yes";
    location.reload();
  };
  const echo=await watchPage(s.base+"/?tab=chats#"+room,{dir:s.dir,open:4200,
    first:"void ("+exercise+")("+JSON.stringify(room)+","+JSON.stringify(other)+")",
    read:'({ready:sessionStorage.switched,restored:window.joint.state.ref===sessionStorage.expected,ref:!!document.querySelector(".ref-chip"),draft:document.querySelector("#input").value})'});
  assert.deepEqual(echo,{ready:"yes",restored:true,ref:true,draft:"Unsent first draft"});
  assert.equal((await s.get("/api/rooms/"+other+"/messages")).body.length,0);
});

test("a foreground request records progress and visible text with a local stand-in", async t=>{
  const {s,room}=await fixture(t);
  await s.post("/api/rooms/"+room,{one:true,to:["writer"]});
  const exercise=async()=>{
    Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});
    while(!window.joint?.state.messages.some(m=>m.from==="writer"))await new Promise(r=>setTimeout(r,25));
    const {state,send}=window.joint;
    const field=document.querySelector("#input");
    field.value="A second question";
    field.dispatchEvent(new Event("input",{bubbles:true}));
    window.submitted=await send();
  };
  const r=await watchPage(s.base+"/?tab=chats#"+room,{dir:s.dir,open:4200,
    first:"void ("+exercise+")()",
    read:'(()=>{const {state,latency}=window.joint;const id=state.messages.findLast(m=>m.from==="you").id;return {sent:window.submitted,timing:latency.read(id),done:state.messages.some(m=>m.round===id && m.from==="writer")}})()'});
  assert.ok(r.sent && r.done && r.timing?.progress!=null && r.timing.answer>=r.timing.progress && r.timing.finish>=r.timing.answer,JSON.stringify(r));
  assert.ok(Number.isFinite(r.timing.answer)&&Number.isFinite(r.timing.finish));
  console.log("Local stand-in frame opportunities (ms)", r.timing);
});
