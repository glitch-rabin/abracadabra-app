// Run with ABRA_BEFORE_WEB pointing at a saved web/ to compare on the same machine.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {root,startServer} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage} from "./window.mjs";

function replay(room,roomCount=1) {
  const {state,renderThread,onMessage,onTurn,renderTree}=window.redraw;
  if (state.roomId!==room) throw Error("Waiting for chat initialization");
  if(roomCount>1) {
    const active=state.rooms.find(r=>r.id===room);
    const group=state.projects.find(p=>p.id===active.project);
    state.projects=[group,...Array.from({length:4},(_,i)=>({...group,id:"demo"+i,name:"Project "+i}))];
    state.rooms=[active,...Array.from({length:roomCount-1},(_,i)=>({...active,id:"r"+i,name:"Chat "+i,
      count:10+i%7,project:state.projects[i%5].id,updatedAt:"2026-09-01T00:00:00Z"}))];
    renderTree();
  }
  const blocks=document.querySelector("#blocks");
  const thread=document.querySelector("#thread");
  const make=(i)=>({room, id:"m"+i, from:i%2?"writer":"you",kind:"msg",ts:"2026-10-01T04:00:00Z",
    ...(i%2?{round:"m"+(i-1)}:{to:["writer"]}),
    text:i%2?"**Test "+i+"**\n\nA short answer with a formatted list.\n\n- First observation\n- Second observation\n- A proposed change for next week.":"Question "+i+" about growth experiments."});
  const report=[];
  for (const size of [22,100,384]) {
    state.messages=Array.from({length:size},(_,i)=>make(i));
    renderThread({stick:true});
    const times=[],totals=[],counts=[];
    for(let i=0;i<6;i++){
      const old=new Set(blocks.children);
      const next=state.messages.length;
      const h=thread.scrollHeight;
      const start=performance.now();
      onMessage(make(next));
      const after=thread.scrollHeight;
      const elapsed=performance.now()-start;
      void document.body.offsetHeight;
      if(i) totals.push(performance.now()-start);
      if(!h || !after || blocks.children.length!==next+1) throw Error("Bad thread "+blocks.children.length+" / "+(next+1));
      if(i) times.push(elapsed);
      counts.push([...blocks.children].filter(n=>!old.has(n)).length);
    }
    report.push({size,counts,times,totals,withSidebar:totals.slice().sort((a,b)=>a-b)[2],median:times.slice().sort((a,b)=>a-b)[2],total:blocks.children.length,words:blocks.textContent.length});
  }
  const sidebar=document.querySelector("#tree .chat-row.is-current a.chat");
  const turn={room,id:"stream",agent:"writer",by:"you",round:"m388",startedAt:Date.now(),doing:"writing",steps:[],text:"Initial"};
  onTurn(turn);
  const body=blocks.querySelector(".take.is-live .prose");
  renderThread();
  onTurn({...turn,text:"Updated answer"});
  const continuous=body?.isConnected && body.textContent==="Updated answer";
  return {report,continuous,lamp:!!sidebar?.isConnected && !!sidebar.querySelector(".lamp-live")};
}

async function check(source) {
  const env={};
  const mock=await startServer({env,prepare({dir}){
    const dest=env.ABRACADABRA_WEB_DIR=path.join(dir,"web");
    fs.cpSync(source,dest,{recursive:true});
    fs.appendFileSync(path.join(dest,"app.js"),"\nwindow.redraw={state,renderThread,onMessage,onTurn,renderTree};\n");
  }});
  try{
    return await watchPage(mock.base+"/?tab=chats#"+mock.room, {
      dir:mock.dir,open:1800,read:"("+replay+")("+JSON.stringify(mock.room)+","+(Number(process.env.ABRA_BENCH_ROOMS)||1)+")"
    });
  }finally{await mock.stop();}
}

test("chat appends rebuild at most two blocks and live bodies survive redraws",async()=>{
  needsTheTool();
  const before=process.env.ABRA_BEFORE_WEB && await check(process.env.ABRA_BEFORE_WEB);
  const after=await check(path.join(root,"web"));
  console.log(JSON.stringify({before,after,rooms:Number(process.env.ABRA_BENCH_ROOMS)||1}));
  for(const [i,row] of after.report.entries()){
    assert.ok(row.counts.every(n=>n<=2),JSON.stringify(row.counts));
    if(before) assert.equal(row.words,before.report[i].words);
  }
  assert.equal(after.continuous,true);
  assert.equal(after.lamp,true);
});
