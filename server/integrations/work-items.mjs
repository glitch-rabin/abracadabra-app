// An accepted assignment belongs to its project even when its source expires.
// No action here sends a message, starts an agent or writes back to the source.
import path from "node:path";
import {randomUUID} from "node:crypto";
import {privateStore} from "./service.mjs";

const check=(ok,message,status=400)=>{
  if (!ok) throw Object.assign(new Error(message),{safe:true,status});
};
function text(value,label,max,required=false) {
  const clean=typeof value==="string" ? value.trim() : "";
  check(clean || !required,`Enter a ${label}.`);
  check(clean.length<=max,`Use at most ${max} characters for the ${label}.`);
  check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(clean),`Remove control characters from the ${label}.`);
  return clean;
}

const transitions=new Map([
  ["review",  {from:["active"],to:"review"}],
  ["approve", {from:["review"],to:"approved"}],
  ["revise",  {from:["review","approved"],to:"active"}],
  ["finish-private",{from:["active"],to:"done"}],
  ["complete",{from:["approved"],to:"done"}],
  ["reopen",  {from:["done"],to:"active"}],
]);

export function createWorkItems({home,now,ensureRoom}) {
  // Keep a compact index and one private file per item. A long reply should
  // never make unrelated jobs uneditable under privateStore's file size cap.
  const {get,set}=privateStore(path.join(home,"work-items"));
  const key=(project,id="")=>JSON.stringify(["work",1,project.id,id]);
  const ids=project=>new Set(get(key(project)) || []);
  const read=(project,id)=>get(key(project,id));
  const list=(project,canReply)=>[...ids(project)].map(id=>{
    const record=read(project,id);
    const {work}=record;
    return canReply && work.source==="agentmail" && work.status==="approved"
      ? {...work,canReply:!!canReply(record)} : work;
  })
    .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));

  function write(project,record,action,at=now()) {
    const {work}=record;
    work.updatedAt=at;
    work.version++;
    const revision=action==="review" ? work.history.filter(e=>e.action==="review").length+1 : null;
    work.history.push({action,at,...(revision?{revision,text:work.reply}:{})});
    check(Buffer.byteLength(JSON.stringify(record))<950000,"The history for this job is full.",409);
    set(key(project,work.id),record);
  }
  function accept(project,item,mailBinding) {
    const {id,source,mailboxId,title,from,body,url,locator}=item;
    const index=ids(project);
    if (index.has(id)) return id;
    index.add(id);
    const next=[...index];
    check(Buffer.byteLength(JSON.stringify(next))<950000,"The project work index is full.",409);
    // The index makes an item visible. If the app stopped between the two
    // writes, the next acceptance finishes registration of the original item.
    if (!read(project,id)) {
      const at=now();
      const work={id,source,title,from,body,at:item.at || at,roomId:"",status:"active",
        reply:"",version:0,history:[],...(url?{url}:{}),...(mailboxId?{mailboxId}:{})};
      write(project,{work,locator:locator || null,...(mailBinding?{mailBinding}:{})},source==="manual"?"create-work":"accept",at);
    }
    set(key(project),next);
    return id;
  }
  function approved(project,id,version) {
    check(ids(project).has(id),"This work isn’t in this project.",404);
    const record=read(project,id);
    const {work}=record;
    check(version===work.version,"This job changed. Review the latest version first.",409);
    check(work.source==="agentmail" && work.status==="approved" && work.reply,"Approve an AgentMail reply first.",409);
    check(!work.delivery || work.delivery.state==="failed","A reply was already attempted. Check AgentMail before taking further action.",409);
    return record;
  }
  // A crash after this write can never leave a retryable delivery. Only an
  // unambiguous rejection permits the user to start a new confirmation.
  function begin(project,id,version,{from,to}) {
    const record=approved(project,id,version);
    const at=now();
    record.work.delivery={state:"unknown",from,to,at};
    write(project,record,"send-reply",at);
    return record.work.version;
  }
  function finish(project,id,version,state) {
    const record=read(project,id);
    const {work}=record;
    check(work.version===version && work.delivery?.state==="unknown" && ["accepted","unknown","failed"].includes(state),
      "The delivery record changed. Check AgentMail for its status.",409);
    work.delivery.state=state;
    if(state==="accepted")work.status="done";
    write(project,record,"reply-"+state);
  }
  function act(project,{action,id,version,title,body,from,reply}) {
    if (action==="create-work") return accept(project,{
      id:randomUUID(),source:"manual",title:text(title,"title",320,true),
      body:text(body,"description",12000),from:text(from,"requester",240) || "You",
    });
    check(ids(project).has(id),"This work isn’t in this project.",404);
    const record=read(project,id);
    const {work}=record;
    if (action==="open-work") {
      check(typeof ensureRoom==="function","Chat is unavailable. Try again later.",503);
      // The caller verifies the linked room belongs to this project and can
      // recover an archived room. Reopening a healthy link changes nothing.
      const roomId=ensureRoom(project,structuredClone(work));
      check(typeof roomId==="string" && roomId,"Couldn’t open the project chat.",503);
      if (roomId===work.roomId) return id;
      work.roomId=roomId;
    } else {
      const change=transitions.get(action);
      check(version===work.version,"This job changed. Review the latest version first.",409);
      check(change?.from.includes(work.status),"That action is unavailable at this stage.",409);
      if (action==="approve" || action==="complete")
        check(reply===undefined || reply===work.reply,"The reply changed. Review it again.",409);
      if (action==="finish-private") {
        check(!work.delivery || work.delivery.state!=="unknown","Resolve the pending delivery first.",409);
        work.privateNote=text(reply,"private note",20000) || work.privateNote || "";
        work.reply="";
      }
      if (action==="review") work.reply=text(reply,"reply",20000,true);
      work.status=change.to;
    }
    write(project,record,action);
    return id;
  }
  return {ids,list,accept,act,approved,begin,finish,
    handles:action=>action==="create-work" || action==="open-work" || transitions.has(action)};
}
