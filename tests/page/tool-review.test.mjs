import test from "node:test";
import assert from "node:assert/strict";
import {startServer} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";

test("Tools reviews the exact source, opts out of agent access by default and runs in the selected project",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const project=(await s.get("/api/state")).body.rooms[0].project;
  const created=await s.post("/api/tools",{project,name:"Campaign counter",inputs:[{id:"campaign",label:"Campaign"}],
    code:"console.log(JSON.parse(process.env.TOOL_INPUT).campaign.toUpperCase())"});
  assert.equal(created.status,200);
  async function exercise() {
    window.steps={};
    const steps=window.steps;
    const q=selector=>document.querySelector(selector);
    async function wait(selector) {
      steps.at=selector;
      for(;;){
        const node=q(selector);
        if(node&&!node.disabled) return node;
        await new Promise(r=>setTimeout(r,20));
      }
    }
    (await wait("#tools-open")).click();
    const prefix='[data-tool="campaign-counter"] ';
    (await wait(prefix+".tool-meta")).click();
    steps.unapproved=!q(prefix+".tool-run-btn");
    (await wait(prefix+"[data-tool-review]")).click();
    const code=await wait(prefix+".tool-review pre");
    steps.source=code.textContent.includes("toUpperCase()");
    steps.agents=q(prefix+".tool-grant input").checked;
    steps.width=code.clientWidth;
    (await wait(prefix+"[data-tool-approve]")).click();
    const field=await wait(prefix+'[data-tool-input="campaign"]');
    field.value="Launch";
    field.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait(prefix+".tool-run-btn")).click();
    steps.value=(await wait(prefix+".tool-out pre")).textContent;
    steps.at="done";
  }
  const seen=await watchPage(s.base+"/#"+s.room,{dir:s.dir,open:2500,first:"void ("+exercise+")()",read:"window.steps"});
  assert.equal(seen.at,"done");
  assert.equal(seen.unapproved,true);
  assert.equal(seen.source,true);
  assert.equal(seen.agents,false);
  assert.ok(seen.width>100);
  assert.equal(seen.value,"LAUNCH");
});

test("a late result and unsent inputs stay out of the next project, even for a shared tool",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function exercise() {
    const {createPersonalTools}=await import("/ui/personal-tools.js");
    const stage=document.createElement("section");
    document.body.append(stage);
    const el=(tag,attrs={},...kids)=>{
      const node=document.createElement(tag);
      for(const [name,value] of Object.entries(attrs)){
        if(value==null||value===false) continue;
        if(name==="text") node.textContent=value;
        else if(name.startsWith("on")) node.addEventListener(name.slice(2),value);
        else node.setAttribute(name,value);
      }
      node.append(...kids.flat().filter(Boolean));
      return node;
    };
    let project={id:"a",name:"First"}, finish;
    const tool={id:"shared",name:"Shared",version:"one",inputs:[{id:"text",type:"text"}],approved:true,
      kind:"script",connections:[],approvalId:"local"};
    const $=s=>stage.querySelector(s);
    const ui=createPersonalTools({
      $,el,icon:()=>null,state:{panel:"tools"},projectForTools:()=>project,notifyCount:()=>{},
      api:async(path,body)=>{
        if(path==="/api/tools/run"){
          window.sent=[body.project,body.version,body.inputs.text];
          return new Promise(resolve=>{finish=resolve;});
        }
        return {tools:[tool]};
      },
      panelShell:(name,...items)=>stage.replaceChildren(...items),
    });
    await ui.loadTools();
    $(".tool-meta").click();
    const input=$("[data-tool-input]");
    input.value="only-first";
    input.dispatchEvent(new Event("input"));
    $(".tool-run-btn").click();
    project={id:"b",name:"Second"};
    await ui.loadTools();
    $(".tool-meta").click();
    finish({output:"late result"});
    await new Promise(r=>requestAnimationFrame(r));
    window.seen={input:$("[data-tool-input]").value,hasResult:Boolean($(".tool-out")),sent:window.sent};
  }
  const seen=await watchPage(s.base+"/#"+s.room,{dir:s.dir,open:1800,first:"void ("+exercise+")()",read:"window.seen"});
  assert.deepEqual(seen,{input:"",hasResult:false,sent:["a","one","only-first"]});
});
