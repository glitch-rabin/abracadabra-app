// Single-recipient AgentMail replies. All authority is derived from the accepted
// server record. An in-memory review expires after five minutes or on restart.
// `on()`: is Team inbox switched on? It says so with a number that is a new one each time it is
// switched on (Parts.since), so a reply that was called off by the switch stays called off.
import {createHash,randomUUID} from "node:crypto";

const check=(ok,message,status=409)=>{
  if(!ok)throw Object.assign(new Error(message),{safe:true,status});
};
const hash=values=>createHash("sha256").update(JSON.stringify(values)).digest("hex");
const receipt=locator=>"inbox|agentmail|reply|"+hash([locator.mailboxId,locator.externalId]);
const stale="This confirmation expired or changed. Review the reply again.";
const busy="Another reply is in progress. Wait for it to finish.";

export function createInboxReplies({ledger,mail,clock,config,valid,get,set,on=()=>true}) {
  const pending=new Set(), previews=new Map();
  function eligible(project,data,{work,locator,mailBinding}) {
    if(!mailBinding || work.source!=="agentmail" || locator?.source!=="agentmail" ||
      !locator.threadId || !locator.externalId || work.mailboxId!==locator.mailboxId ||
      work.id!==hash([project.id,"agentmail",work.mailboxId,locator.externalId]) ||
      !data.mail.identity || mailBinding.identity!==data.mail.identity ||
      !data.mail.mailboxes.some(box=>box.id===work.mailboxId && (box.email || box.id)===mailBinding.email) ||
      !data.bindings.some(b=>b.source==="agentmail" && b.projectId===project.id &&
        b.mailboxId===work.mailboxId && b.token===mailBinding.token)) return false;
    return work.status==="approved" && work.reply && (!work.delivery || work.delivery.state==="failed") &&
      !get(receipt(locator));
  }
  function read(project,id,version) {
    valid(project);
    const data=config();
    const record=ledger.approved(project,id,version);
    check(eligible(project,data,record),"Check the original mailbox assignment and reply status in AgentMail.");
    const proof=hash([project.id,id,version,record.mailBinding,record.locator,record.work.reply,record.work.from]);
    return {data,record,proof};
  }
  async function act(project,body) {
    const since=on();
    const {action,id,version,token,confirm}=body;
    const send=action==="send-reply";
    const allowed=send ? ["action","id","version","token","confirm"] : ["action","id","version"];
    check(Object.keys(body).every(key=>allowed.includes(key)),"Only the original message and approved reply can be used.",400);
    check(!pending.has(id),busy);
    const {data,record,proof}=read(project,id,version);
    const now=clock();
    for(const [key,p] of previews)if(now<p.created || now>=p.expires)previews.delete(key);
    const prior=previews.get(id);
    if(send) {
      check(confirm===true,"Confirm the reviewed reply before sending.",400);
      check(prior && prior.token===token && prior.proof===proof,stale);
    }
    previews.delete(id);
    pending.add(id);
    try {
      // Always reload the original. Never pin a credential, attachment or an HTML
      // rendering in the review. Only the server can use the resulting callable.
      const {preview,submit,proof:original}=await mail.inspect(data.mail,record.locator,record.work);
      check(read(project,id,version).proof===proof,stale);
      const verified=hash([proof,original,preview]);
      if(!send) {
        const created=clock(), token=randomUUID();
        previews.set(id,{created,expires:created+300_000,token,proof,verified});
        return {workId:id,deliveryPreview:{token,...preview,reply:record.work.reply}};
      }
      check(prior.verified===verified && clock()>=prior.created && clock()<prior.expires,stale);
      // The original was read again just now, which takes a while. The part can have been switched off meanwhile.
      check(since && on()===since,"Team inbox was switched off before this went out, so it was not sent.");
      // Sync private writes before any network write. The second mark also
      // fences the same original message if its mailbox moves to another project.
      const key=receipt(record.locator);
      const next=ledger.begin(project,id,version,preview);
      set(key,{attempted:true});
      let state="unknown";
      try {state=await submit()} catch { /* Ambiguous. Never replay. */ }
      try {
        ledger.finish(project,id,next,state);
        if(state==="failed")set(key,null);
      } catch {
        check(false,"Couldn’t save the delivery result. Check AgentMail before taking further action.",500);
      }
      return {workId:id};
    } finally {pending.delete(id)}
  }
  return {act,eligible,busy:id=>id===undefined ? pending.size>0 : pending.has(id)};
}
