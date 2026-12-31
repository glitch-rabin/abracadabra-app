import {test} from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {startServer,fakeAgent} from "../../server/tests/helpers.mjs";
import {needsTheTool,watchPage} from "./window.mjs";

// No microphone or real speech service. Only proceed after verifying the
// synthetic bridge, even if a future test shell includes native dictation.
async function fixture(exercise,arg){
  const calls=[];
  window.result={};
  try {
    const q=selector=>document.querySelector(selector);
    const until=async(check)=>{
      for(let i=0;i<90;i++){
        if(check())return;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      throw Error("Timed out: "+check);
    };
    const mock={respond:async()=>({ok:true})};
    const fake=body=>{calls.push(body);return mock.respond(body)};
    // WebKit can replace the messageHandlers proxy after hash navigation.
    const install=()=>{
      const handlers=window.webkit.messageHandlers;
      const dictation={postMessage:fake};
      for(const [target,name,value] of [[handlers,"dictation",dictation],
        [window.webkit,"messageHandlers",{shell:handlers.shell,dictation}]]){
        try {Object.defineProperty(target,name,{value,configurable:true})}catch{}
        if(window.webkit.messageHandlers.dictation?.postMessage===fake)break;
      }
      if(window.webkit.messageHandlers.dictation?.postMessage!==fake)throw Error("Missing mock dictation bridge");
    };
    install();
    const press=button=>{install();button.click()};
    window.webkitSpeechRecognition=window.SpeechRecognition=class {start(){throw Error("Unexpected browser start")}};
    const emit=(id,type,text,extra={})=>window.dispatchEvent(new CustomEvent("abra-dictation",{detail:{id,type,text,...extra}}));
    const type=(el,text)=>{el.value=text;el.dispatchEvent(new Event("input",{bubbles:true}))};
    const shortcut=input=>input.dispatchEvent(new KeyboardEvent("keydown",{key:"Î",code:"KeyD",altKey:true,shiftKey:true,bubbles:true,cancelable:true}));
    const details=await exercise({q,until,mock,calls,emit,type,shortcut,press},arg);
    window.result={calls,details};
  }catch(err){window.result={failed:err.message,calls}}
}
async function page(t,exercise){
  needsTheTool();
  const s=await startServer({agents:dir=>[fakeAgent("codex",path.join(dir,"codex.jsonl"))]});
  t.after(()=>s.stop());
  const other=(await s.post("/api/projects",{name:"Second project"})).body.id;
  const room=(await s.post("/api/rooms",{project:other})).body.id;
  const seen=await watchPage(s.base+"/#"+s.room,{
    dir:s.dir,open:3900,first:"void ("+fixture+")("+exercise+","+JSON.stringify({room,home:s.room})+")",
    read:"window.result"
  });
  assert.ok(seen?.details,JSON.stringify(seen));
  const ids=seen.calls.filter(c=>c.action==="start").map(c=>c.id);
  assert.equal(new Set(ids).size,ids.length);
  for(const call of seen.calls){
    assert.match(call.id,/^[0-9a-f-]{36}$/);
    assert.ok(ids.includes(call.id));
    assert.ok(Object.keys(call).every(k=>["id","action","lang","permission"].includes(k)),"No draft text in bridge requests");
  }
  assert.equal((await s.get("/api/state")).body.turns.length,0);
  assert.equal((await s.get("/api/studio")).body.jobs.length,0);
  return seen;
}

test("Dictate at the caret, revise partial words, stop for final text, and keep edits and scope changes safe",async t=>{
  const seen=await page(t,async({mock,calls,emit,type,shortcut})=>{
    const {createVoice}=await import("/ui/voice.js");
    const input=document.createElement("input"),button=document.createElement("button"),status=document.createElement("div");
    input.type="search";
    document.body.append(input,button,status);
    let dest="first",updates=0;
    input.oninput=()=>updates++;
    const voice=createVoice({input,button,status,icon:()=>"mic",scope:()=>dest});
    input.value="Review launch";
    input.setSelectionRange(6,6);
    shortcut(input);
    await Promise.resolve();
    const first=calls.at(-1).id;
    emit(first,"partial","campaign");
    emit(first,"partial","the campaign");
    const partial=input.value;
    button.click();
    emit(first,"final","the spring campaign");
    emit(first,"end");
    const final=[input.value,input.selectionStart,voice.on(),updates];
    await voice.start();
    const second=calls.at(-1).id;
    emit(first,"partial","overwritten");
    emit(second,"partial","before");
    type(input,"My own words");
    emit(second,"final","lost edits");
    const manual=[input.value,voice.on()];
    await voice.start();
    const third=calls.at(-1).id;
    dest="another";
    emit(third,"partial","wrong place");
    const moved=[input.value,voice.on()];
    let finish;
    mock.respond=body=>body.action==="start"?new Promise(r=>finish=r):Promise.resolve({ok:true});
    const starting=voice.start();
    const last=calls.at(-1).id;
    window.dispatchEvent(new Event("blur"));
    const waiting=voice.on();
    window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",cancelable:true}));
    finish({ok:true});
    await starting;
    emit(last,"final","late");
    voice.destroy();
    shortcut(input);
    return {partial,final,manual,moved,waiting,closed:!voice.on() && status.hidden,text:input.value};
  });
  assert.deepEqual(seen.details,{partial:"Review the campaign launch",final:["Review the spring campaign launch",26,false,3],
    manual:["My own words",false],moved:["My own words",false],waiting:true,closed:true,text:"My own words"});
  assert.deepEqual(seen.calls.map(c=>c.action),["start","stop","start","cancel","start","cancel","start","cancel"]);
});

test("Chat and Studio dictation explain denied permissions and cancel across rooms, projects and tabs",async t=>{
  const seen=await page(t,async({q,until,mock,calls,emit,type,press},{room,home})=>{
    const mic=q("#voice-btn"),input=q("#input"),note=q("#voice-status");
    location.hash=room;
    await until(()=>!mic.hidden && q("#crumb-project").textContent.includes("Second project"));
    mock.respond=async body=>body.action==="start"?{ok:false,error:"Allow Abracadabra in System Settings → Privacy & Security → Speech Recognition.",permission:"speech"}:{ok:true};
    press(mic);
    await until(()=>note.textContent.includes("Speech Recognition"));
    const speech=note.textContent;
    if(!note.getClientRects().length || !mic.getClientRects().length)throw Error("Permission recovery is hidden");
    note.querySelector("button").click();
    mock.respond=async()=>({ok:true});
    press(mic);
    const denied=calls.at(-1).id;
    emit(denied,"error",null,{error:"Access denied.",permission:"microphone"});
    emit(denied,"end");
    const microphone=note.textContent;
    note.querySelector("button").click();
    type(input,"Current draft");
    press(mic);
    const held=calls.at(-1).id;
    emit(held,"partial","for this project");
    location.hash=home;
    await until(()=>q("#crumb-project").textContent.includes("General"));
    emit(held,"final","wrong chat");
    const isolated=input.value;
    location.hash=room;
    await until(()=>q("#crumb-project").textContent.includes("Second project"));
    const restored=input.value;
    press(mic);
    const crossing=calls.at(-1).id;
    q('#side-tabs [data-nav="studio"]').click();
    await until(()=>!q("#studio").hidden && !q("#make-voice").hidden);
    emit(crossing,"final","wrong tab");
    const studio=q("#make-input"),make=q("#make-voice");
    press(make);
    const take=calls.at(-1).id;
    if(!make.getClientRects().length || !q("#make-voice-status").getClientRects().length)throw Error("Studio dictation is hidden");
    emit(take,"partial","Directed spot");
    const switchTo=name=>[...document.querySelectorAll("#tree .studio-pick")].find(el=>el.querySelector(".chat-title").textContent.trim()===name).click();
    switchTo("General");
    emit(take,"final","wrong project");
    const other=studio.value;
    switchTo("Second project");
    const brief=studio.value;
    press(make);
    const final=calls.at(-1).id;
    emit(final,"final","at dawn");
    emit(final,"end");
    return {speech,microphone,isolated,restored,other,brief,finished:studio.value,quiet:q("#make-voice-status").hidden,chat:input.value};
  });
  const {speech,microphone,...fields}=seen.details;
  assert.match(speech,/Privacy & Security.*Speech Recognition.*Open Settings/);
  assert.equal(speech.split("Speech Recognition").length,2);
  assert.match(microphone,/Privacy & Security.*Microphone.*Open Settings/);
  assert.deepEqual(fields,{isolated:"",restored:"Current draft for this project",other:"",brief:"Directed spot",finished:"Directed spot at dawn",quiet:true,chat:"Current draft for this project"});
  assert.deepEqual(seen.calls.filter(c=>c.action==="settings").map(c=>c.permission),["speech","microphone"]);
  assert.equal(seen.calls.filter(c=>c.action==="cancel").length,3);
});
