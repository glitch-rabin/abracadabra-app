// Exercise the UI only. No message, original ID, credentials or contact leaves this local fixture.
import {test} from "node:test";
import assert from "node:assert/strict";
import {startServer} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";

async function exercise(id) {
  const q = selector => document.querySelector(selector);
  const wait = async (label,test) => {
    window.step=label;
    while (!test()) await new Promise(r=>setTimeout(r,30));
  };
  const click = selector => {
    const el=q(selector);
    if(!el || !el.getClientRects().length || el.disabled || el.closest("[inert]")) throw Error("Cannot use "+selector);
    el.click();
  };
  const at=new Date().toISOString();
  const item={id:"mail-1",source:"agentmail",mailboxId:"desk@example.invalid",
    title:"Launch notes",from:"Lee <lee@example.invalid>",at,updatedAt:at,roomId:"",
    status:"approved",reply:"Use the revised launch notes. <b>Tomorrow</b>",version:3,canReply:true,history:[]};
  const preview={token:"local-only",from:item.mailboxId,to:"lee@example.invalid",subject:item.title,reply:item.reply};
  const calls=[];
  const real=window.fetch.bind(window);
  window.fetch=async(url,opts)=>{
    if (!new URL(url,location.href).pathname.startsWith("/api/project-inbox/")) return real(url,opts);
    const body=JSON.parse(opts?.body || "{}");
    if (body.action) calls.push(body);
    if (body.action==="send-reply") Object.assign(item,{status:"done",version:4,canReply:false,delivery:{state:"accepted",to:preview.to,from:preview.from,at}});
    return Response.json({projectId:id,items:[],work:[item],workId:body.action?item.id:undefined,
      ...(body.action==="prepare-reply"?{deliveryPreview:preview}:{}),
      agentmail:{assigned:[item.mailboxId],available:true,mailboxes:[],credential:"keychain",syncedAt:at},
      extra:{assigned:false,available:false}});
  };
  try {
    await wait("chat",()=>q("#stage #input") && q("#side-tabs .nav-label"));
    [...document.querySelectorAll("#side-tabs .nav-label")].find(n=>n.textContent.trim()==="Inbox").click();
    await wait("work",()=>q(".pi-work") && !q(".pi-feed").inert);
    click(".pi-work summary");
    const prepare='[data-work-action="prepare-reply"]';
    const send='[data-work-action="send-reply"]';
    await wait("approved actions",()=>q(prepare));
    click(prepare);
    await wait("review",()=>q(".wq-delivery[open]"));
    const message=q(".wq-outgoing").textContent;
    const shown=q(".wq-envelope").textContent.includes(preview.to) && q(".wq-envelope").textContent.includes(preview.from);
    click(".wq-delivery .wb-btn");
    await wait("cancel",()=>!q(".wq-delivery"));
    const cancelled=calls.length===1 && !q(".wq-outgoing");
    click(prepare);
    await wait("second review",()=>q(send));
    click(send);
    await wait("receipt",()=>q('.pi-work[data-state="done"]') && !q(".wq-delivery"));
    window.result={shown,cancelled,plain:message===item.reply,calls,receipt:q(".pi-work").textContent.includes("AgentMail accepted")};
    window.step="done";
  } catch(e){window.step+=" / "+e.message}
}

test("Inbox shows the exact AgentMail reply and address, cancels cleanly, then submits only a confirmed token",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  const {body:p}=await s.post("/api/projects",{name:"Letterpress"});
  const page=await watchPage(s.base+"/?tab=chats&project="+encodeURIComponent(p.id),{
    dir:s.dir,open:4800,first:"void ("+exercise+")("+JSON.stringify(p.id)+")",
    read:'({step:window.step,result:window.result,notice:document.querySelector(".pi-status")?.textContent})'});
  assert.equal(page.step,"done",JSON.stringify(page));
  const prepare={action:"prepare-reply",id:"mail-1",version:3};
  assert.deepEqual(page.result,{shown:true,plain:true,cancelled:true,receipt:true,
    calls:[prepare,prepare,{...prepare,action:"send-reply",confirm:true,token:"local-only"}]});
});
