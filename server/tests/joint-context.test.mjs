import test from "node:test";
import assert from "node:assert/strict";
import {firstPrompt,nextPrompt,chatMessages} from "../prompts.mjs";
import {formatInline} from "../../web/ui/inline.js";

const me={id:"a",name:"A"};
const msg=(id,from,text,fields={})=>({id,from,text,kind:"msg",ts:1,...fields});
function build(history, {all=history, recall,trigger=history.at(-1)}={}) {
  const common={me,members:[me,{id:"b",name:"B"}],room:{name:"Room"},project:{name:"Project"},you:"User",
    history,fresh:history,all,recall,trigger,nameOf:()=>"User",caller:"User",context:{memory:{empty:true,person:[]}}};
  return [firstPrompt(common),nextPrompt(common),chatMessages(common).map(m=>m.content).join("\n")];
}
for (const length of [1500,1501,6000,20000]) {
  test("current request stays whole through each adapter at "+length,()=>{
    const text="X".repeat(length-5)+"TAIL!";
    for(const s of build([msg("1","you",text)])) assert.ok(s.includes(text));
  });
}
test("selected replies, out-of-window handoffs and recalls preserve endings",()=>{
  const hand=msg("1","b","H".repeat(3000)+"hand-end");
  const pick=msg("2","b","P".repeat(3200)+"pick-end",{picked:true});
  const old=msg("3","b","C".repeat(3000)+"context-end");
  const ask=msg("4","you","Continue",{ref:"1"});
  for(const s of build([pick,old,ask],{all:[hand,pick,old,ask]})){
    assert.ok(s.includes(hand.text) && s.includes(pick.text));
    assert.ok(!s.includes("context-end"));
  }
  for(const s of build([ask],{all:[hand,ask],recall:hand,trigger:hand}))assert.ok(s.includes(hand.text));
});
test("formatting only acts on original text and retains safe link semantics",()=>{
  const fmt=s=>formatInline(s,()=>null,()=>"");
  assert.equal(fmt("**bold** and *italic*"),"<strong>bold</strong> and <em>italic</em>");
  assert.equal(fmt("<paper> & notes"),"&lt;paper&gt; &amp; notes");
  assert.equal(fmt('[read](</one two/report.pdf>)'),'<button type="button" class="text-file" data-file="/one two/report.pdf">read</button>');
  const result=fmt("[**a**](https://example.test/a?b=c&d=e) and https://example.test.");
  assert.equal(result.match(/<a /g).length,2);
  assert.ok(result.includes('b=c&amp;d=e') && !result.includes("<strong>"));
  assert.equal(fmt("[a](other:example)"),"[a](other:example)");
});

test("a queued request and a pick the next agent has already seen survive an empty delta",()=>{
  const old=msg("0","a","stale-picked",{picked:true});
  const user=msg("1","you","First");
  const pick=msg("2","b","X".repeat(6000)+"END-OF-PICK",{picked:true});
  const next=msg("3","you","Y".repeat(6000)+"END-OF-NEXT");
  const all=[old,user,pick,next];
  for (const rendered of build([],{all,trigger:next})) {
    assert.ok(rendered.includes(pick.text));
    assert.ok(rendered.includes(next.text));
    assert.ok(!rendered.includes(old.text));
  }
});

import {contextDraft} from "../../web/ui/review-sheet.js";
test("context drafting is repeatable and keeps project words out of a global proposal",()=>{
  const fields={person:"Alex",project:"One",requests:["Project question","Project question"],existing:""};
  for(const global of [true,false]){
    const text=contextDraft({...fields,global});
    assert.equal(text.includes("Project question"),!global);
    assert.equal(contextDraft({...fields,global,existing:text}),text);
  }
});

import {chatLatency} from "../../web/ui/chat-latency.js";
test("visible progress excludes hidden rooms, vanished nodes and repeat events, even before POST resolves",()=>{
  let time=1, active="a";
  const pending=[];
  const meter=chatLatency({visible:id=>id===active,frame:cb=>pending.push(cb),now:()=>time});
  const tick=t=>{time=t;pending.splice(0).forEach(cb=>cb())};
  const see=(event,room="a",inView=true)=>meter.observe("r",room,event,()=>inView);
  see("progress","b");see("answer","a",false);tick(10);
  see("progress");active="b";tick(20);
  active="a";see("progress","a",false);see("progress");tick(31);
  assert.equal(meter.read("r"),null);
  meter.submit("r",1);
  assert.deepEqual(meter.read("r"),{progress:30,answer:null,finish:null});
  see("progress");see("answer");tick(51);see("finish");tick(101);
  assert.deepEqual(meter.read("r"),{progress:30,answer:50,finish:100});
  for(let i=0;i<64;i++)meter.submit(String(i),0);
  assert.equal(meter.read("r"),null);
});
