// Sync uses only the read-only list APIs. A separate, explicit reply review checks
// one original message. Never load attachments, remote images or arbitrary URLs.
// https://docs.agentmail.to/api-reference/inboxes/messages/{get,reply}
import fs from "node:fs";
import path from "node:path";
import {parseEnv} from "node:util";
import {createHash,randomUUID} from "node:crypto";
import * as keychain from "../keychain.mjs";

const error = (message,status=400)=>Object.assign(new Error(message),{status,safe:true});
const fingerprint = key=>createHash("sha256").update(key).digest("hex");
const validItem = name=>/^abra\.agentmail\.[a-f0-9-]{36}$/.test(name);
const text = (value,n=160)=>typeof value==="string" ? value.replace(/\p{C}/gu," ").trim().slice(0,n) : "";
const validId = id=>typeof id==="string" && /^[^\\/?#%\p{Z}\p{C}]{1,254}$/u.test(id) && !/^\.+$/.test(id);
const rejectedLabel=/^(sent|draft|spam|blocked|trash|unauthenticated|outbound|outbox|scheduled|bounced)$/i;
const unsafe=()=>error("Couldn’t verify a single sender and mailbox. Check the original message in AgentMail.",409);
// Deliberately narrow: AgentMail supplies either an address or Display Name <address>.
// Never take a second address, a group or a malformed display name as a recipient.
function address(raw) {
  if(typeof raw!=="string" || raw.length>512 || /[\p{C}\p{Zl}\p{Zp}]/u.test(raw)) throw unsafe();
  const value=raw.trim();
  const email=/^[^<>,;@]*<([^<>]+)>$/.exec(value)?.[1] || value;
  const pair=/^([A-Za-z0-9_+.!#$%&'*^~=?{}|-]{1,64})@([A-Za-z0-9.-]+)$/.exec(email);
  if(!pair || email.length>254 || /^\.|\.\.|\.$/.test(pair[1]) || !pair[2].includes(".") ||
    pair[2].split(".").some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))) throw unsafe();
  return pair[1]+"@"+pair[2].toLowerCase();
}
function verifyOriginal(data,config,locator,work) {
  const mailbox=config.mailboxes.find(box=>box.id===locator.mailboxId);
  const from=address(mailbox?.email || mailbox?.id);
  const to=address(data?.from);
  const empty=list=>list===undefined || list===null || (Array.isArray(list) && list.length===0);
  if(data.inbox_id!==locator.mailboxId || data.message_id!==locator.externalId ||
    !locator.threadId || data.thread_id!==locator.threadId || to!==address(work.from) ||
    !Array.isArray(data.labels) || data.labels.some(label=>typeof label!=="string" || rejectedLabel.test(label)) ||
    !Array.isArray(data.to) || data.to.length!==1 || address(data.to[0])!==from ||
    !empty(data.cc) || !empty(data.bcc) ||
    (!empty(data.reply_to) && (!Array.isArray(data.reply_to) || data.reply_to.length!==1 || address(data.reply_to[0])!==to))) throw unsafe();
  if(config.mailboxes.some(box=>(box.email || box.id).toLowerCase()===to.toLowerCase()) ||
    from.toLowerCase()===to.toLowerCase()) throw unsafe();
  // Never trust the display name or substitute an unreviewed Reply-To.
  for(const [name,value] of Object.entries(data.headers || {})) {
    if(/^reply-to$/i.test(name) && address(value)!==to) throw unsafe();
    if(/^(cc|bcc|resent-to|resent-cc|resent-bcc)$/i.test(name) && value) throw unsafe();
    if(/^auto-submitted$/i.test(name) && String(value).toLowerCase()!=="no") throw unsafe();
  }
  const subject=text(data.subject,320) || "(No subject)";
  if(subject!==work.title) throw unsafe();
  return {from,to,subject};
}

async function json(res,max) {
  const chunks=[];
  let size=0;
  for await (const part of res.body) {
    size+=part.byteLength;
    if(size>max) throw providerError();
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
const providerError = status=>error(status===401||status===403 ?
  "Check the AgentMail key and its read permissions." : status===429 ?
  "AgentMail is busy. Try again in a minute." : "Couldn’t read AgentMail. Check the connection and try again.",502);

function envKey(root,env) {
  let key=env.AGENTMAIL_API_KEY;
  if (!key && root) {
    const workspace=root;
    try {
      const file=path.join(workspace,".env");
      const stat=fs.lstatSync(file);
      if (stat.isFile() && stat.size<256000) key=parseEnv(fs.readFileSync(file,"utf8")).AGENTMAIL_API_KEY;
    } catch { /* Optional local configuration. */ }
  }
  return typeof key==="string" && keychain.looksLikeKey(key.trim()) ? key.trim() : "";
}

export function createAgentMail({root,env=process.env,vault=keychain,fetcher=fetch}) {
  const environment=()=>envKey(root,env);
  function credential(config) {
    return config.item ? "keychain" : environment() ? "env" : "";
  }
  async function access(config) {
    let key;
    try { key=config.item ? validItem(config.item) && await vault.readKey(config.item) : environment(); }
    catch { /* Failed Keychain reads are deliberately indistinguishable. */ }
    if (!key || !keychain.looksLikeKey(key)) throw error(config.item ?
      "Unlock your Mac Keychain or reconnect AgentMail." : "Add your AgentMail key first.",409);
    return key;
  }
  async function request(key,mailboxId,pageToken,signal,messageId) {
    const url=new URL("https://api.agentmail.to/v0/inboxes");
    if (mailboxId) {
      if (!validId(mailboxId)) throw error("Choose a valid mailbox.");
      url.pathname+="/"+encodeURIComponent(mailboxId)+"/messages";
      if(messageId!==undefined) {
        if(!validId(messageId)) throw unsafe();
        url.pathname+="/"+encodeURIComponent(messageId);
      } else {
        url.searchParams.set("limit","50");
        for (const name of ["spam","blocked","unauthenticated","trash"])
          url.searchParams.set("include_"+name,"false");
      }
    } else {
      url.searchParams.set("limit","100");
      if (pageToken) url.searchParams.set("page_token",pageToken);
    }
    let res;
    try {
      res=await fetcher(url,{method:"GET",headers:{Authorization:"Bearer "+key,Accept:"application/json"},
        credentials:"omit",redirect:"error",signal});
      if (!res.ok) {await res.body?.cancel();throw providerError(res.status)}
      return await json(res,2_000_000);
    } catch { throw providerError(res?.status) }
  }
  async function discover(config,value) {
    const key=value===undefined ? await access(config) : typeof value==="string" ? value.trim() : "";
    if (!keychain.looksLikeKey(key)) throw error("Enter a valid AgentMail API key.");
    const signal=AbortSignal.timeout(15000);
    const found=new Map();
    let token;
    for(let page=0;page<5;page++) {
      const data=await request(key,null,token,signal);
      if(!Array.isArray(data?.inboxes) || data.inboxes.length>100) throw providerError();
      for (const row of data.inboxes) {
        const id=row?.inbox_id;
        if (!validId(id) || (row.status && row.status!=="active")) continue;
        const email=text(row.email,254)||id;
        const display=text(row.display_name,96);
        found.set(id,{id,email,name:display && display!==email ? display+" · "+email : email});
      }
      token=data.next_page_token;
      if (!token) break;
      if (typeof token!=="string" || token.length>4096 || page===4)
        throw error("Use an AgentMail key scoped to at most 500 inboxes.");
    }
    let item=config.item||"";
    if (value!==undefined) {
      item="abra.agentmail."+randomUUID();
      try {
        if(!await vault.writeKey(item,key)) throw new Error();
      } catch {
        await forget(item);
        throw error("Allow Mac Keychain access to save the AgentMail key.",503);
      }
    }
    return {item,identity:fingerprint(key),mailboxes:[...found.values()]};
  }
  async function forget(item) {
    if (validItem(item)) await vault.removeKey(item);
  }
  async function reader(config) {
    const key=await access(config);
    if (config.identity!==fingerprint(key)) throw error("AgentMail credentials changed. Discover mailboxes again.",409);
    return async mailboxId=>{
      const signal=AbortSignal.timeout(15000);
      if(!validId(mailboxId)) throw error("Invalid mailbox.");
      const data=await request(key,mailboxId,null,signal);
      if(!Array.isArray(data?.messages) || data.messages.length>50) throw providerError();
      const results=[];
      for (const m of data.messages) {
        if (!m || (m.inbox_id && m.inbox_id!==mailboxId)) continue;
        if (Array.isArray(m.labels) && m.labels.some(v=>rejectedLabel.test(v))) continue;
        const from=text(m.from,256);
        if (from.replace(/^.*<([^>]+)>$/,"$1").toLowerCase()===mailboxId.toLowerCase()) continue;
        results.push({id:m.message_id,threadId:m.thread_id,title:m.subject,from,at:m.timestamp || m.created_at,body:m.preview});
      }
      return results;
    };
  }
  // The key and callable never leave this process or enter the preview token.
  // The caller must persist a delivery attempt synchronously before calling submit.
  async function inspect(config,locator,work) {
    if(!validId(locator?.externalId) || !validId(locator.mailboxId)) throw unsafe();
    const key=await access(config);
    if(fingerprint(key)!==config.identity) throw error("AgentMail credentials changed. Discover mailboxes again.",409);
    const original=await request(key,locator.mailboxId,null,AbortSignal.timeout(15000),locator.externalId);
    const preview=verifyOriginal(original,config,locator,work);
    // A user can rotate a key outside the app while the original is loading.
    if(key!==await access(config)) throw error("AgentMail credentials changed. Discover mailboxes again.",409);
    const proof=fingerprint(JSON.stringify([original.from,original.to,original.reply_to,original.timestamp,
      original.subject,original.preview,original.text,original.html]));
    let used=false;
    async function submit() {
      if(used) throw error("Review the reply again.",409);
      used=true;
      const url=new URL("https://api.agentmail.to/v0/inboxes/"+encodeURIComponent(locator.mailboxId)+
        "/messages/"+encodeURIComponent(locator.externalId)+"/reply");
      try {
        const res=await fetcher(url,{method:"POST",redirect:"error",credentials:"omit",signal:AbortSignal.timeout(15000),
          headers:{Authorization:"Bearer "+key,Accept:"application/json","Content-Type":"application/json"},
          body:JSON.stringify({to:[preview.to],text:work.reply,reply_all:false,track_opens:false})});
        if(!res.ok) {
          await res.body?.cancel();
          return [400,401,403,404,422,429].includes(res.status) ? "failed" : "unknown";
        }
        const receipt=await json(res,16000);
        return validId(receipt?.message_id) && receipt.message_id!==locator.externalId &&
          receipt.thread_id===locator.threadId ? "accepted" : "unknown";
      } catch {return "unknown"}
    }
    return {preview,proof,submit};
  }
  return {credential,discover,reader,forget,inspect};
}
