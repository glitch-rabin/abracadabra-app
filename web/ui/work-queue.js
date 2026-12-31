// The inbox owns the source list. The work queue keeps only view state and
// unsaved text in this project's scratchpad. Approvals always use the server copy.
const phases = {active:"In progress",review:"Review reply",approved:"Approved",done:"Done"};
const source = {extra:"Requests",agentmail:"AgentMail",manual:"Local"};
const actions = {accept:"Accepted", "create-work":"Created", "open-work":"Linked chat",
  review:"Ready for review", approve:"Reply approved", revise:"Editing reopened",
  "finish-private":"Finished privately", complete:"Marked done locally", reopen:"Reopened", "send-reply":"Reply submitted for delivery",
  "reply-accepted":"Accepted by AgentMail", "reply-unknown":"Check delivery", "reply-failed":"AgentMail declined the reply"};
const stamp = s => new Date(s).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const clean = s => String(s || "").replace(/[\u202a-\u202e\u2066-\u2069]/g,"");

export function createWorkQueue(ctx, {button,update,report,feed}) {
  const {el,icon,ui,modal,project,notice} = ctx;
  const q = ui.queue ??= {view:"open",expanded:"",drafts:new Map(),limit:14};
  const draftKey=id=>"abra.replyDraft.v1."+encodeURIComponent(project.id)+"."+encodeURIComponent(id);
  function forget(id) {
    q.drafts.delete(id);
    try { localStorage.removeItem(draftKey(id)); } catch {}
  }
  function restore(job) {
    if (job.status!=="active" || q.drafts.has(job.id)) return;
    try {
      const saved=JSON.parse(localStorage.getItem(draftKey(job.id)));
      if (saved?.version===job.version && typeof saved.text==="string") q.drafts.set(job.id,saved.text);
    } catch {}
  }
  const div = (name,...children) => el("div",{class:"wq-"+name},...children);
  const text = (tag,words,attrs={}) => el(tag,{text:clean(words),dir:"auto",...attrs});
  const bar = div("bar");
  const tabs = el("div",{class:"wq-tabs",role:"group","aria-label":"Filter requests"});
  const search = el("input",{type:"search",placeholder:"Search requests","aria-label":"Search requests",
    autocomplete:"off",oninput:()=>{q.search=search.value;q.limit=14;draw();}});
  search.value=q.search || "";
  bar.append(tabs,el("label",{class:"wq-search"},icon("search",14),search));
  let last, focusNext;
  const add = button("New request",create,"plus","btn",{id:"work-new",disabled:true});
  function create() {
    const fields = q.newWork ??= {title:"",body:"",from:""};
    const field=(key,title,placeholder,max,lines=0)=>{
      const input=el(lines?"textarea":"input",{id:"work-"+key,maxlength:max,placeholder,
        ...(lines?{rows:lines}:{type:"text"}),dir:"auto",oninput:()=>{
          fields[key]=input.value; save.disabled=!fields.title.trim();
        }});
      input.value=fields[key];
      return el("label",{},text("span",title),input);
    };
    const save=el("button",{type:"submit",id:"work-create",class:"wb-primary",
      text:"Create request",disabled:!fields.title.trim()});
    const error=el("p",{role:"alert",class:"pi-error"});
    const form=el("form",{class:"wq-new"},
      field("title","Request","What needs doing?",320),
      field("from","Requested by","You",240),
      field("body","Details","What would a good result look like?",12000,4),error,
      div("footer",text("small",project.name),button("Cancel",()=>dialog.close()),save));
    const dialog=modal("New request",form);
    dialog.classList.add("wq-dialog");
    form.onsubmit=async e=>{
      e.preventDefault();
      if(form.inert||!fields.title.trim())return;
      form.inert=true;
      const result=await update({action:"create-work",...fields});
      form.inert=false;
      if(result){delete q.newWork;dialog.close();q.focus="row";draw();restoreFocus();}
      else error.textContent="Couldn’t save. Check the project and try again.";
    };
    form.querySelector("input").focus();
  }
  function focus(id,reply=false) {
    q.expanded=id;
    q.search=search.value="";
    q.limit=14;
    q.view="open";
    q.focus=reply?"reply":"row";
  }
  function changed(data,body) {
    if (!data.workId) return;
    const item=data.work?.find(w=>w.id===data.workId);
    if(!item) return;
    focus(item.id,body.action==="revise");
    if(item.status==="done") {
      q.view="done";
      notice(body.action==="send-reply" && item.delivery?.state==="accepted"
        ? "AgentMail accepted the reply." : "Marked done in this project. Nothing was sent.");
    }
    if(["review","revise","reopen","complete","finish-private"].includes(body.action)) forget(item.id);
  }
  // A review token lives only in this dialog. Approval in the work queue never sends a message.
  async function addressReply(item) {
    const {id,version,reply} = item;
    const data = await update({action:"prepare-reply",id,version});
    if (!data || !feed.isConnected) return;
    const draft = data.deliveryPreview;
    const work = data.work?.find(w=>w.id===id);
    if (!draft?.token || !draft.from || !draft.to || draft.reply!==reply ||
        work?.version!==version || work.status!=="approved" || work.reply!==reply ||
        data.projectId!==project.id || data.workId!==id) {
      return report("The request changed. Check the approved reply and its destination again.",true);
    }
    const lines = el("dl",{class:"wq-envelope"});
    for (const [name,value] of [["Project",project.name],["From",draft.from],["To",draft.to],["Subject",draft.subject]]) {
      lines.append(text("dt",name),text("dd",value || "(No subject)",{dir:"ltr"}));
    }
    const cancel = button("Cancel",()=>dialog.close(),null,"btn");
    const send = button("Send reply",async () => {
      if (send.disabled || !dialog.open || !feed.isConnected) return;
      send.disabled=true;
      cancel.disabled=true;
      status.textContent="Sending via AgentMail…";
      const result = await update({action:"send-reply",id,version,token:draft.token,confirm:true});
      if (result) dialog.close();
      else {
        status.textContent="Couldn’t confirm delivery. Check the work item and Sent mail before taking another action.";
        cancel.disabled=false;
        cancel.textContent="Close";
      }
    },"pass","primary",{"data-work-action":"send-reply"});
    const status = text("small","One recipient · Plain text",{role:"status"});
    const dialog = modal("Reply via AgentMail",lines,
      el("p",{class:"wq-outgoing",dir:"auto",text:reply}),div("footer",status,cancel,send));
    dialog.classList.add("wq-dialog","wq-delivery");
    cancel.focus();
  }

  function workRow(item) {
    const {id,status,version,reply} = item;
    const act=(action,words,style="btn",glyph=null,extra=()=>({}))=>
      button(words,()=>update({action,id,version,...extra()}),glyph,style,{"data-work-action":action});
    const title = el("summary",{},icon(status==="done"?"check":status==="review"?"edit":"todo",16),
      div("copy",text("strong",item.title),text("small",[source[item.source],item.from].filter(Boolean).join(" · "))),
      text("span",item.delivery?.state==="unknown" ? "Check delivery" :
        item.delivery?.state==="accepted" && status==="done" ? "Sent to AgentMail" : phases[status],{class:"wq-state"}),text("time",stamp(item.updatedAt)),icon("right",13));
    const content = div("body");
    const row=el("details",{class:"pi-item pi-work", "data-state":status,open:q.expanded===id},title,content);
    const build=()=>{
      if(content.childElementCount) return;
      const request=div("brief",
        item.mailboxId && text("small","Received by "+item.mailboxId),
        item.body && text("p",item.body,{class:"pi-excerpt"}));
      const chat=act("open-work",item.roomId?"Return to chat":"Open in Chats","btn","chat");
      const links=div("links",status!=="done" || item.roomId ? chat : null);
      if(item.url && /^https:\/\/app\.clickup\.com\/t\//.test(item.url)){
        links.append(el("a",{href:item.url,target:"_blank",rel:"noopener noreferrer",text:"Open in ClickUp"}));
      }
      if(request.childElementCount)content.append(request);
      if(item.privateNote)content.append(div("read",text("strong","Private note"),text("p",item.privateNote)));
      if(links.childElementCount)content.append(links);
      const copy=button("Copy reply",async()=>{
        try {await navigator.clipboard.writeText(reply);notice("Reply copied. Nothing was sent.");}
        catch {const selection=window.getSelection();selection.selectAllChildren(content.querySelector(".wq-reply"));report("Press ⌘C to copy the selected reply.");}
      },"copy","btn");
      if(status==="active") {
        restore(item);
        const draft=q.drafts.get(id) ?? reply;
        const field=el("textarea",{rows:4,dir:"auto",maxlength:20000,
          "aria-label":"Reply draft",placeholder:"Write a reply or bring an answer back from chat."});
        if(row.open)field.id="work-reply";
        field.value=draft;
        const review=act("review","Review reply","primary","right",()=>({reply:field.value}));
        const local=text("small","Saved for review on this Mac");
        field.onkeydown=event=>{
          if((event.metaKey||event.ctrlKey) && event.key==="Enter" && !event.isComposing){
            event.preventDefault();review.click();
          }
        };
        const sync=(edited=false)=>{
          const full=field.value.length>20000;
          review.disabled=!field.value.trim() || full;
          let hint="Review before approving this reply.";
          if(edited){
            q.drafts.set(id,field.value);
            try {
              if(field.value.trim())localStorage.setItem(draftKey(id),JSON.stringify({version,text:field.value}));
              else localStorage.removeItem(draftKey(id));
              hint=field.value.trim()?"Draft saved on this Mac.":"Write your reply here.";
            } catch {hint="Only in this window. Copy before closing."}
          }
          local.textContent=full?"Shorten to 20,000 characters.":hint;
        };
        field.oninput=()=>sync(true);
        sync();
        content.append(el("label",{class:"wq-write"},text("span","Reply"),field),
          div("footer",local,item.delivery?.state!=="unknown" &&
            act("finish-private","Finish privately","btn","check",()=>({reply:field.value})),review));
      } else {
        const privateFinish=item.history.at(-1)?.action==="finish-private";
        const caption=status==="review"?"Review reply":status==="approved"?"Approved reply":"Final reply";
        if (reply) content.append(div("read",text("strong",caption),text("p",reply,{class:"wq-reply"})));
        const outcome=item.delivery;
        const delivery=outcome?.state==="accepted" ? "AgentMail accepted the reply to "+outcome.to :
          outcome?.state==="unknown" ? "Delivery uncertain. Check Sent mail before replying manually." :
          outcome?.state==="failed" ? "AgentMail declined the reply. Review again to retry." : "";
        const footer=div("footer",text("small",delivery || (status==="done"?"Completed locally":
          status==="approved" && item.source==="agentmail" ? item.canReply ? "" : "Verify the original message and Sent folder in AgentMail." :
          "Nothing will be sent.")));
        if(status==="review")footer.append(act("revise","Edit","link","edit"),act("approve","Approve reply","primary","check"));
        if(status==="approved") {
          const canSend=item.source==="agentmail" && item.canReply===true && !["accepted","unknown"].includes(outcome?.state);
          footer.append(act("revise","Edit","link","edit"),copy,act("complete","Mark done",canSend?"btn":"primary","check"));
          if(canSend) footer.append(button("Review delivery",()=>addressReply(item),"pass","primary",
            {"data-work-action":"prepare-reply","aria-haspopup":"dialog"}));
        }
        if(status==="done") {
          if(reply && !privateFinish)footer.append(copy);
          footer.append(act("reopen","Reopen","btn","again"));
        }
        content.append(footer);
      }
      const history=el("details",{class:"wq-history"},el("summary",{},icon("right",11),"Activity"),
        el("ol",{},item.history.map(e=>el("li",{},e.revision ?
          el("details",{class:"wq-revision"},el("summary",{},icon("right",11),"Reply for review · v"+e.revision),text("p",e.text)) :
          text("span",actions[e.action]||e.action),text("time",stamp(e.at))))));
      content.append(history);
    };
    if(row.open)build();
    row.ontoggle=()=>{
      if(!row.isConnected)return;
      if(!row.open){if(q.expanded===id)q.expanded="";content.replaceChildren();return;}
      q.expanded=id;
      for(const other of feed.querySelectorAll(".pi-work[open]")) if(other!==row){
        other.open=false;
        other.querySelector(".wq-body").replaceChildren();
      }
      build();
      const input=content.querySelector("textarea");
      if(input)input.id="work-reply";
    };
    return row;
  }
  function draw(data=last) {
    last=data;
    const {work,items,incoming,errors,empty,toggle,dismissed}=data;
    const target=ui.showWork;
    if(target) {
      delete ui.showWork;
      const job=work.find(w=>w.id===target.id);
      if(job){
        focus(job.id,target.review);
        if(job.status==="done")q.view="done";
        restore(job);
        if(target.reply){
          if(job.status!=="active")notice("Reopen or edit this reply before replacing it.");
          else if(q.drafts.get(job.id)?.trim() && q.drafts.get(job.id)!==job.reply)notice("Your unsaved draft is still here. Copy the answer to replace it.");
          else q.drafts.set(job.id,target.reply);
        }
      } else notice("This request is no longer available in this project.");
    }
    const byId=new Set(work.map(w=>w.id));
    const unclaimed=items.filter(item=>!byId.has(item.id));
    const open=work.filter(w=>w.status!=="done");
    const attention=open.filter(w=>w.status==="review"||w.status==="approved");
    const done=work.filter(w=>w.status==="done");
    const chats=(ctx.rooms||[]).filter(r=>!r.archived && !r.done && (r.pending || (r.task && !r.workId)))
      .map(room=>({chat:room,title:room.name,from:room.pending?"Agent approval":"Chat task"}));
    const approvals=chats.filter(r=>r.chat.pending);
    const tasks=chats.filter(r=>!r.chat.pending);
    const chatRow=({chat,title,from})=>el("button",{
      type:"button",class:"wq-chat",onclick:()=>ctx.openRoom(chat.id)
    },icon(chat.pending?"inbox":"todo",16),div("copy",text("strong",title||"Open chat"),text("small",from)),
      text("span",chat.pending?"Review":"Open"),icon("right",13));
    const nav=(view,label,count)=>el("button",{type:"button",class:"wb-link","data-work-view":view,
      "aria-pressed":String(q.view===view && !dismissed),onclick:()=>{
        q.view=view;q.limit=14;data.select();tabs.querySelector('[data-work-view="'+view+'"]')?.focus();
      }},label,count?text("span",String(count)):null);
    tabs.replaceChildren(nav("open","Open",open.length+unclaimed.length+chats.length),
      nav("needs","Needs you",attention.length+unclaimed.length+approvals.length),nav("done","Done",done.length));
    const find=q.search?.trim().toLowerCase()||"";
    const matches=item=>!find || [item.title,item.body,item.from,item.reply,source[item.source]].some(v=>v?.toLowerCase().includes(find));
    const selected=(dismissed?items:(q.view==="done"?done:q.view==="needs"?[...approvals,...attention,...unclaimed]:[...approvals,...open,...unclaimed,...tasks])).filter(matches);
    const expandedIndex=selected.findIndex(x=>x.id===q.expanded);
    if(expandedIndex>=q.limit)q.limit=expandedIndex+1;
    const rows=selected.slice(0,q.limit).map(item=>item.chat?chatRow(item):!dismissed&&byId.has(item.id)?workRow(item):incoming(item));
    const bottom=[];
    if(!rows.length)bottom.push(div("empty",text("p",find?"No requests match your search.":q.view==="done"?"Completed requests will appear here.":q.view==="needs"?"You’re all caught up.":empty)));
    if(selected.length>q.limit)bottom.push(button("Show more",()=>{q.limit+=14;draw();},"down"));
    if(toggle)bottom.push(toggle);
    feed.replaceChildren(...errors,...rows,...bottom);
    if(q.focus){
      const field=q.focus==="reply"&&feed.querySelector("#work-reply");
      const point=field||feed.querySelector(".pi-work[open] > summary");
      delete q.focus;
      focusNext=point;
    }
  }
  function restoreFocus() {
    if(!focusNext?.isConnected)return;
    focusNext.focus({preventScroll:true});
    focusNext.scrollIntoView({block:"nearest"});
    focusNext=null;
  }
  return {add,bar,draw,changed,restoreFocus};
}
