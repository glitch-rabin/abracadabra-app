// The assignment registry holds no messages. Every project has a separate
// private cache per assigned mailbox. A new assignment always starts empty.
import {createHash,randomUUID} from "node:crypto";
import {privateStore} from "./service.mjs";
import {createAgentMail} from "./inbox-agentmail.mjs";
import {createWorkItems} from "./work-items.mjs";
import {createInboxReplies} from "./inbox-replies.mjs";

// The second source of requests lives in a file of its own. A copy of the app
// without that file offers the mailbox source only, and names nothing else.
let createExtraInbox=null;
try {({createExtraInbox}=await import("./inbox-extra.mjs"))}
catch(err) {if(err?.code!=="ERR_MODULE_NOT_FOUND")throw err}

const registry="inbox|assignments|v1";
const failure=(message,status=400)=>Object.assign(new Error(message),{safe:true,status});
const check=(ok,message,status)=>{if(!ok)throw failure(message,status)};
const statusOf = new Map([["accept","accepted"],["dismiss","dismissed"],["restore","new"]]);
const clean=(s,n)=>typeof s==="string" ? s.replace(/[\p{Cf}\p{Cs}\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu," ").trim().slice(0,n) : "";
const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stamp=raw=>Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString() : "";
const newest=(a,b)=>b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
function link(value) {
  if (typeof value!=="string" || value.length>1500) return "";
  try {
    const url=new URL(value);
    if(url.protocol==="https:" && !url.username && !url.password) return url.href;
  } catch {}
  return "";
}
function merge(binding,rows,existing,accepted) {
  check(Array.isArray(rows),"The inbox returned an invalid result.",502);
  const prior=new Map(existing.map(row=>[row.id,row]));
  const {source,mailboxId,projectId}=binding;
  // The second source returns a snapshot of open requests. A completed, reassigned or
  // externally cleared item should disappear after the next successful sync.
  // The AgentMail response is a page, so retain older previews up to the cap.
  const items=source==="extra" ? new Map() : prior;
  for (const row of rows.slice(0,100)) {
    if (typeof row?.id!=="string" || !row.id.trim() || row.id.length>2048) continue;
    const id=hash([projectId,source,mailboxId,row.id]);
    const threadId=typeof row.threadId==="string" && row.threadId.length<=2048 ? row.threadId : "";
    const locator={source,mailboxId,externalId:row.id,threadId};
    items.set(id,{id,source,mailboxId,locator,status:prior.get(id)?.status || (accepted.has(id)?"accepted":"new"),
      title:clean(row.title,320) || (source==="agentmail"?"(No subject)":"Untitled request"),
      from:clean(row.from,240),at:stamp(row.at),body:clean(row.body,2400),url:link(row.url)});
  }
  // privateStore caps files at 1 MB. Bound by both count and encoded size.
  let bytes=0;
  return [...items.values()].sort(newest).slice(0,80).filter(item=>
    (bytes+=Buffer.byteLength(JSON.stringify(item))+1)<800000);
}

export function createInbox({root,home,store,env,vault,fetcher,clock=Date.now,ensureRoom,on,
  extra=createExtraInbox ? createExtraInbox({root}) : null,mail=createAgentMail({root,env,vault,fetcher})}) {
  // What this copy can read from. The page shows a source only when it is listed here.
  const sources=extra ? ["agentmail","extra"] : ["agentmail"];
  const {get,set}=privateStore(home);
  const pending=new Map();
  let configuring=false;
  const config=()=>get(registry) || {mail:{mailboxes:[]},bindings:[]};
  const key=b=>b.projectId+"|inbox|"+b.source+"|"+b.token;
  const read=b=>get(key(b)) || {items:[],syncedAt:"",attemptedAt:"",problem:""};
  const valid=project=>check(project?.id && store.projects.has(project.id),"Choose an existing project.",404);
  const owner=(data,source,mailboxId="")=>data.bindings.find(b=>b.source===source && b.mailboxId===mailboxId);
  const assigned=(data,project,source)=>data.bindings.filter(b=>b.projectId===project.id && (!source || source===b.source));
  const current=b=>store.projects.has(b.projectId) && config().bindings.some(v=>v.token===b.token);
  const now=()=>new Date(clock()).toISOString();
  const ledger=createWorkItems({home,now,ensureRoom});
  const replies=createInboxReplies({ledger,mail,clock,config,valid,get,set,on});
  const available=()=>{try{return extra?.available()===true}catch{return false}};

  function list(project) {
    valid(project);
    const data=config(), items=[];
    function who(b) {
      return {projectId:b?.projectId||"",projectName:store.projects.get(b?.projectId)?.name || ""};
    }
    function feed(source) {
      const bindings=assigned(data,project,source);
      const caches=bindings.map(read);
      // Raw message and thread IDs stay on the host, including before acceptance.
      for(const cache of caches) for(const {locator,...item} of cache.items) items.push(item);
      return {syncedAt:caches.map(c=>c.syncedAt).sort()[0]||"",problem:caches.find(c=>c.problem)?.problem||""};
    }
    const credential=mail.credential(data.mail);
    const mailboxes=data.mail.mailboxes.map(box=>({...box,...who(owner(data,"agentmail",box.id))}));
    const extraOwner=owner(data,"extra");
    return {projectId:project.id,
      agentmail:{available:!!credential,credential,mailboxes,
        assigned:assigned(data,project,"agentmail").map(b=>b.mailboxId),...feed("agentmail")},
      ...(extra ? {extra:{available:available(),...who(extraOwner),assigned:extraOwner?.projectId===project.id,...feed("extra")}} : {}),
      items:items.sort(newest),work:ledger.list(project,record=>replies.eligible(project,data,record))};
  }

  // Clear old private files before changing ownership. The token also fences
  // responses from an earlier refresh, even if a source is quickly reconnected.
  function save(data,removed) {
    for (const b of removed) set(key(b),null);
    data.bindings=data.bindings.filter(b=>!removed.includes(b));
    set(registry,data);
  }
  async function configure(project,body) {
    const {action,source,mailboxId,fromProjectId}=body;
    const data=config();
    check(sources.includes(source),"Choose a source.");
    if (action==="assign" || action==="disconnect") {
      if (source==="agentmail") check(data.mail.mailboxes.some(m=>m.id===mailboxId),"Choose a discovered mailbox.");
      const id=source==="extra" ? "" : mailboxId;
      const old=owner(data,source,id);
      if(action==="disconnect") {
        check(old?.projectId===project.id,"This source isn’t assigned to the project.",409);
        save(data,[old]);
        return;
      }
      if(old?.projectId===project.id)return;
      check(!old || fromProjectId===old.projectId,"Confirm the move from the current project.",409);
      check(old || !fromProjectId,"The assignment changed. Refresh and try again.",409);
      if(source==="extra")check(available(),"Configure Requests on this Mac first.",409);
      else {
        check(mail.credential(data.mail),"Connect AgentMail first.",409);
        check(assigned(data,project,source).length<12,"Assign at most 12 mailboxes to one project.");
      }
      data.bindings.push({source,mailboxId:id,projectId:project.id,token:randomUUID()});
      save(data,old?[old]:[]);
      return;
    }
    check(source==="agentmail" && ["connect","discover","forget"].includes(action),"Unknown inbox action.");
    if(action==="connect") check(typeof body.key==="string" && body.key.trim(),"Enter an AgentMail key.");
    const prior=data.mail;
    const updated=action==="forget" ? {mailboxes:[]} :
      await mail.discover(prior,action==="connect"?body.key:undefined);
    const ids=new Set(updated.mailboxes.map(box=>box.id));
    const removed=data.bindings.filter(b=>b.source==="agentmail" &&
      (updated.identity!==prior.identity || !ids.has(b.mailboxId)));
    data.mail=updated;
    try {valid(project);save(data,removed)}
    catch(err){
      if(updated.item && prior.item!==updated.item)await mail.forget(updated.item);
      throw err;
    }
    if (prior.item && prior.item!==updated.item) await mail.forget(prior.item);
  }

  async function refresh(project,{source,manual}) {
    check(source===undefined || sources.includes(source),"Choose a valid source.");
    const data=config();
    let reader;
    const targets=assigned(data,project,source).filter(b=>sources.includes(b.source));
    if(source) check(targets.length,"Assign this source to the project first.",409);
    async function pull(b) {
      if(!current(b))return;
      let rows,problem="";
      try {
        if (b.source==="agentmail") {
          const fetchMessages=await (reader??=mail.reader(data.mail));
          if(!current(b))return;
          rows=await fetchMessages(b.mailboxId);
        } else {
          if(!available())throw failure("Configure Requests on this Mac to refresh.",409);
          rows=await extra.pull();
        }
        if(!Array.isArray(rows))throw new Error();
      } catch(err) {
        problem=err?.safe===true ? clean(err.message,200) :
          "Couldn’t refresh "+(b.source==="extra"?"Requests":"AgentMail")+". Check access and try again.";
      }
      if(!current(b))return;
      // Re-read for local accept/dismiss actions taken while the request ran.
      const cached=read(b), at=now();
      set(key(b),problem ? {...cached,attemptedAt:at,problem} :
        {items:merge(b,rows,cached.items,ledger.ids(project)),attemptedAt:at,syncedAt:at,problem:""});
    }
    async function sync(b) {
      if (pending.has(b.token)) return pending.get(b.token);
      const last=Date.parse(read(b).attemptedAt);
      if (Number.isFinite(last) && clock()>=last && clock()-last<(manual===true ? 1500 : 60000)) return;
      const task=pull(b).finally(()=>pending.delete(b.token));
      pending.set(b.token,task);
      return task;
    }
    // Limit simultaneous requests, including when several inboxes are assigned.
    const queue=targets.slice();
    const worker=async()=>{while(queue.length)await sync(queue.shift())};
    await Promise.all(Array.from({length:Math.min(queue.length,3)},worker));
  }
  async function act(project,body) {
    try{
      valid(project);
      check(body && typeof body.action==="string","Choose an inbox action.");
      if(body.action==="prepare-reply" || body.action==="send-reply") {
        check(!configuring,"Wait for the mailbox settings to finish updating.",409);
        const result=await replies.act(project,body);
        return {...list(project),...result};
      }
      if(ledger.handles(body.action)){
        check(!body.id || !replies.busy(body.id),"Wait for this reply to finish.",409);
        const workId=ledger.act(project,body);
        return {...list(project),workId};
      }
      const status=statusOf.get(body.action);
      if (status) {
        const data=config();
        for(const binding of assigned(data,project)) {
          const cache=read(binding), item=cache.items.find(row=>row.id===body.id);
          if (!item) continue;
          // Commit work first. Retrying the cache write is safe and cannot
          // overwrite a reply or approval with the latest source preview.
          if (body.action==="accept") {
            const box=binding.source==="agentmail" && data.mail.mailboxes.find(m=>m.id===binding.mailboxId);
            ledger.accept(project,item,box ? {token:binding.token,identity:data.mail.identity,email:box.email || box.id} : null);
          }
          item.status=status;
          set(key(binding),cache);
          return body.action==="accept" ? {...list(project),workId:item.id} : list(project);
        }
        if(body.action==="accept" && ledger.ids(project).has(body.id))
          return {...list(project),workId:body.id};
        throw failure("That item is no longer in this project.",404);
      }
      if(body.action==="refresh") await refresh(project,body);
      else {
        check(!configuring && !replies.busy(),"Another inbox change is in progress. Try again.",409);
        configuring=true;
        try { await configure(project,body) } finally { configuring=false }
      }
      return list(project);
    } catch(err) {
      if(err?.safe)throw err;
      throw failure("Couldn’t update this inbox. Check local storage and try again.",500);
    }
  }
  return {list,act};
}
