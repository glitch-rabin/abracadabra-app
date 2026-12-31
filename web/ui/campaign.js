import { projectInbox } from "./project-inbox.js";
import { projectModels } from "./project-models.js";
import { previewAccess } from "./connected-tools.js";

const agents = { codex: "Codex", claude: "Claude", hermes: "Hermes", grok: "Grok" };
export const agentName = id => agents[id];
export function fullCrew(saved, roster = agents) {
  return [...(saved || []).filter(id=>Object.hasOwn(roster,id)), ...Object.keys(roster).filter(id=>!saved?.includes(id))];
}
export function skillIssue(id,lead,live = false) {
  if (live) return ""; // Desktop skills are editable instructions, without external account access.
  if (id==="linkedin" && !previewAccess("linkedin")) return "Connect LinkedIn in the preview to enable page context.";
  if (id==="visibility" && ["grok","hermes"].includes(lead)) return "Unavailable for "+agents[lead]+" in this preview. Switch to Codex.";
  return "";
}
const modes = { one:"One", compare:"Compare", swarm:"Swarm" };
const networks = { linkedin:"LinkedIn", x:"X", instagram:"Instagram", tiktok:"TikTok" };
const defaultQuestion = "Which direction brings in better leads? What should we test next?";
const time = value => new Date(value).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});

export function skillList(work) {
  return [
    ["performance","Performance review","Compare spend, leads and qualified costs by creative."],
    ["linkedin","LinkedIn copy","Prepare a company page draft for review."],
    ["headline","Headline test","Propose a single change while keeping the offer fixed."],
    ["visibility","Search visibility","Inspect a buyer question, sources and missing citations."],
    ...(work.workflow ? [["follow-up","Review the next test","Revisit a saved decision and plan another test."]] : []),
  ];
}
function widgets({el,icon}) {
  const div = (name,...kids) => el("div",{class:"wb-"+name},...kids);
  const row = (...kids) => div("row",...kids);
  const button = (label,run,style="btn",ic=null,attrs={}) => el("button",{class:"wb-"+style,type:"button",onclick:run,...attrs},ic && icon(ic,15),label);
  const mini = text => el("small",{text});
  const title = text => el("h1",{text});
  const sub = text => el("h2",{text});
  const p = text => el("p",{text});
  const select = (name,items,value,change) => el("select",{"aria-label":name,onchange:e=>change(e.target.value)},
    Object.entries(items).map(([id,label])=>el("option",{value:id,text:label,selected:id===value})));
  return {div,row,button,mini,title,sub,p,select};
}
function gotoGrowth(ctx,view) {
  ctx.ui.growth = { ...ctx.ui.growth, view, importing:false };
  ctx.go("growth");
}
// Only read room metadata here. The host owns transcripts, approvals and drafts.
function projectRooms(ctx) {
  return (ctx.rooms || []).filter(r => r.id && (!r.project || r.project === ctx.project.id) &&
    !r.archived && !r.chief && !r.done && (r.count || r.pending || r.task))
    .sort((a,b)=>new Date(b.updatedAt) - new Date(a.updatedAt));
}
function roomList(ctx, label, rooms, limit=4) {
  if (!rooms.length) return null;
  const {el,icon} = ctx;
  const {div,sub,mini} = widgets(ctx);
  const item = room => el("button", {
    type:"button", class:"wb-live-room" + (room.pending ? " is-pending" : ""),
    onclick:()=>ctx.openRoom(room.id)
  },
    icon(room.pending ? "inbox" : room.task ? "todo" : "chat",15),
    el("span",{text:room.name || "Untitled chat"}),
    mini(room.pending ? "Needs review" : room.task ? "Task" : room.updatedAt ? time(room.updatedAt) : ""),
    icon("right",12));
  return div("live-list",sub(label),rooms.slice(0,limit).map(item));
}
export function renderInbox(ctx) {
  const {work:w,margin,el,go,act,ask,icon} = ctx;
  const {div,row,button,mini,title,sub,p} = widgets(ctx);
  const change = status => act("request",{status});
  const status = {new:"New request",accepted:"In progress",snoozed:"Later",dismissed:"Dismissed",done:"Completed"}[w.request];
  const revision = w.revisions.find(r=>r.id===w.selected);
  const action = w.receipt ? ["Review experiment",()=>gotoGrowth(ctx,"experiments")] :
    w.approved ? ["Review in Socials",()=>go("socials")] :
    revision || w.brief ? ["Review in Studio",()=>go("studio")] :
    ["Check performance",()=>gotoGrowth(ctx,"performance")];
  const source = (origin,id,details) => el("details",{class:"wb-source"},
    el("summary",{},icon("right",13),el("strong",{text:origin}),mini(id)),p(details));
  const active = w.request==="accepted";
  const task = margin && div("task",
    row(mini(status),div("space"),mini("2 sources · Sample")),
    title("Which notebook ad should we keep?"),
    p("Pick a control for UK team orders. Explain the trade-off between volume and quality, then prepare one new opening line for review."),
    row(w.request === "new" ? [
      button("Accept request",()=>change("accepted"),"primary","check"),
      button("Later",()=>change("snoozed"),"btn"),button("Dismiss",()=>change("dismissed"),"link")
    ] : active ? [
      button(action[0],action[1],"primary"),button("Ask in Chats",()=>ask(defaultQuestion),"btn","chat"),
      button("Mark done",()=>change("done"),"link","check")
    ] : [button("Reopen request",()=>change("new"),"btn","again")]),
    div("sources",
      source("ClickUp","MP-27 · Assignment","Maya Chen · Campaign lead\nChoose the next creative test for UK team orders. Keep the offer and audience fixed."),
      source("AgentMail","Re: MP-27 · Follow-up","Theo Reed · Sales\nWe got more enquiries on the second ad. Can you check which ones actually qualified?")));
  return div("page wb-inbox",
    ctx.live ? [
      row(title("Project inbox"),div("space"),button("Tasks & reminders",()=>go("tasks"),"btn","todo")),
      projectInbox(ctx),
      task,
    ] : task || title("Project inbox"),
    !ctx.live && !margin && !revision && !w.brief && div("task",p("No requests in this project. You can start with an ad report or a new creative."),row(button("Open Growth",()=>go("growth"),"btn","trend"),button("Open Studio",()=>go("studio"),"btn","image"))),
    (revision || w.brief) && div("next",revision && ctx.art(revision.direction,revision,revision.shape),
      div("stack",mini(w.receipt?.result?.needsReview ? "Results changed · Review finding" : w.receipt ? "Delivery simulated" : w.approved ? "Creative approved" : revision ? "Needs approval" : "Brief ready"),
        sub(revision?.headline || "Direction " + w.direction),p(w.verdict ? w.verdict + " · " + w.finding : w.brief || "Review the current version.")),
      button(action[0],action[1],"btn")),
    w.log.length>0 && div("activity",sub("Recent activity"),[...w.log].reverse().slice(0,6).map(event=>
      div("log",el("span",{text:event.label}),mini(time(event.at))))));
}

export function renderChats(ctx) {
  const {el,icon,ui,work:w,mark,act,refresh,go,notice} = ctx;
  const {div,row,button,mini,title,sub,p,select} = widgets(ctx);
  const skills = skillList(w);
  const skill = id => skills.find(s=>s[0]===id)?.[1] || "";
  const roster = ctx.live ? ctx.roster : agents;
  const crew = ui.crew = fullCrew(ui.crew || w.crew, roster);
  const mode = ui.mode ??= "one";
  const n = {one:1,compare:2,swarm:3}[mode];
  const changeMode = m => { ui.mode=m; refresh(); };
  const assign = (index,who) => {
    const old = crew.indexOf(who);
    [crew[old],crew[index]] = [crew[index],crew[old]];
    const issue = skillIssue(ui.skill,crew[0],ctx.live);
    if (issue) notice(issue);
    refresh();
  };
  const author = (id,role) => row(mark(id),el("strong",{text:roster[id] || id}),role && mini(role));
  const output = turn => {
    const swarm = turn.mode==="swarm";
    function answer(a,i) {
      const chosen = turn.chosen === i;
      const label = turn.answers.length===1 ? "Use in brief" : (chosen ? "Selected" : "Choose answer");
      return div("answer"+(chosen?" is-chosen":""),
        author(a.agent,swarm ? ["Analysis","Review","Next step"][i] : null),
        p(swarm ? a.text.replace(/^[^·]+· /,"") : a.text),
        row(chosen ? mini("Selected") : button(label,()=>act("choose",{turn:turn.id,index:i}),"link","check"),
          chosen && (turn.stale ? button("Report changed · Ask again",()=>ctx.ask(turn.question),"btn","again") :
            button("Brief Studio",async()=>{
              const direction = turn.direction || w.direction;
              const apply = async() => {
                if (await act("brief",{direction,turn:turn.id,adId:turn.adId,text:a.text.slice(0,6000)})) go("studio");
              };
              if (direction===w.direction || !w.approved) return apply();
              const dialog = ctx.modal("Switch creative?",div("stack",
                p("Changing direction clears the current approval and draft. Your saved versions stay in Studio."),
                row(button("Cancel",()=>dialog.close()),button("Switch direction",()=>{dialog.close();void apply();},"primary"))));
            },"btn","image"))));
    }
    const messages = turn.answers.map(answer);
    return el("article",{class:"wb-turn"},
      div("question",p(turn.question)),
      row(mini([modes[turn.mode],skill(turn.skill),turn.adId,turn.stale && "Report changed"].filter(Boolean).join(" · ")),div("space"),mini("Sample response")),
      swarm ? div("chain",
        el("details",{open:turn.chosen!==2},el("summary",{},icon("right",13),"Analysis and review"),messages.slice(0,2)),
        messages[2]) : div(turn.mode==="one"?"single":"compare",messages));
  };
  const updateActions = () => {
    send.disabled = Boolean(ui.sending) || !input.value.trim() || crew.length<n;
  };
  const run = async () => {
    const simulate = !ctx.live;
    const original = input.value;
    const question = original.trim();
    if (!question) { input.focus(); return; }
    if (ui.sending) return;
    if (crew.length<n) return notice("Configure more agents in Settings to use this mode.");
    ui.sending = true;
    updateActions();
    try {
      const skill = ui.skill || "";
      const ok = simulate
        ? await act("turn",{question,mode,agent:crew[0],workers:crew.slice(1,n),skill,...ui.focus})
        : await ctx.openChatDraft({text:question,mode,crew:crew.slice(0,n),skill,picks:ui.picks});
      if (ok && ui.prompt===original) {
        ui.prompt = "";
        if (!simulate) ui.focus = null;
      }
    } catch (error) {
      if (input.isConnected) notice(error.message || "Couldn't open the draft. Your prompt is still here.");
    } finally {
      ui.sending = false;
      // A preview request can complete after switching to another project.
      if (document.querySelector("#wb-prompt")?.dataset.project===ctx.project.id) {
        refresh();
        document.querySelector("#wb-prompt")?.focus({preventScroll:true});
      }
    }
  };
  const send = button(ctx.live ? "Open chat draft" : "Run preview",()=>run(),"primary",ctx.live ? "right" : "up");
  const input = el("textarea",{id:"wb-prompt","data-project":ctx.project.id,rows:2,maxlength:6000,
    placeholder:ctx.live ? "Write a prompt for this project…" : "Ask about your report, search visibility or next headline…","aria-label":"Ask about this project",
    oninput:e=>{ui.prompt=e.target.value;updateActions();},
    onkeydown:e=>{if(e.key==="Enter" && !e.shiftKey && !e.isComposing){e.preventDefault();void run();}}});
  input.value=ui.prompt || "";
  updateActions();
  const suggestion = question => button(question,()=>{ input.value=ui.prompt=question; updateActions(); input.focus(); },"suggest","chat");
  const history = div("history",ctx.live ? [
    div("live-start",title("Project draft"),
      w.brief && p(w.brief),
      roomList(ctx,"Recent chats",projectRooms(ctx),6))
  ] : w.turns.length ? w.turns.map(output) :
    div("starter",mini(w.rows.length ? w.rows.length+" ads · "+(w.imported?"CSV report":"Sample report") : "Project chat"),
      title("What should we test next?"),
      w.brief && p(w.brief),suggestion(defaultQuestion),
      suggestion("Draft an alternative headline for this creative."),
      suggestion(w.verdict?"What should we do after our previous decision?":"Which search questions are we missing?")));
  const crewNames = mode==="swarm" ? (ctx.live ? ["Lead","Worker 1","Worker 2"] : ["Analysis","Review","Next step"]) : ["Lead","Compare with"];
  const controls = div("controls",
    div("modes",Object.entries(modes).map(([key,label])=>button(label,()=>changeMode(key),"link",null,{"aria-pressed":String(mode===key)}))),
    div("space"),button(skill(ui.skill)||"Skill",ctx.selectSkill,"link","spark"),send);
  const picker = ctx.live && projectModels(ctx,crew,n,crewNames);
  const workers = div("workers",picker ? picker.triggers : crew.slice(0,n).map((id,i)=>el("label",{},mode==="swarm" && mini(crewNames[i]),mark(id),select(crewNames[i],roster,id,who=>assign(i,who)))),
    div("space"),crew.length<n && button("Configure agents",()=>ctx.configureAgents(),"link"),n===3 && crew.length>=3 && button(w.crew ? "Manage crew" : "Save crew",async()=>{
      if (!w.crew) {
        if (await act("crew",{agents:crew.slice(0,3)})) notice("Crew saved to this project.");
        return;
      }
      const dialog = ctx.modal("Project crew",div("stack",p(w.crew.map((id,i)=>crewNames[i]+" · "+(roster[id] || id)).join("   /   ")),
        row(button("Use saved crew",()=>{ui.crew=fullCrew(w.crew,roster);dialog.close();refresh();},"btn"),
          button("Replace",async()=>{dialog.close();await act("crew",{agents:crew.slice(0,3)});},"btn"),
          button("Forget",async()=>{dialog.close();await act("crew",{agents:null});},"link"))));
    },"link","pin"));
  const page = div("conversation",history,div("compose",
    ui.focus && row(mini("Using "+(ui.focus.adId || "Studio")+" · Direction "+ui.focus.direction+(ui.focus.metric ? (ui.focus.metric==="leads" ? " · Leads" : " · Qualified leads") : "")),
      button("Clear",()=>{ui.focus=null;refresh();},"link","x")),
    input,workers,controls),
    !ctx.live && mini("Simulated replies from project data. No model credits used."));
  if (picker) page.dispose = picker.dispose;
  if (!ctx.live) requestAnimationFrame(()=>{if(history.isConnected)history.scrollTop=history.scrollHeight;});
  return page;
}

export function renderSocials(ctx) {
  const {el,work:w,ui,go,act,margin} = ctx;
  const {div,row,button,mini,title,sub,p,select} = widgets(ctx);
  const rev = w.revisions.find(r => r.id === w.selected);
  const receipt = w.receipt;
  const latest = rev || w.revisions.at(-1);
  const preview = r => ctx.art(r?.direction || w.direction,r || null,r?.shape || "4:5");
  const accounts = ctx.live && button("Accounts & drafts",()=>go("accounts"),"btn","right");
  if (!rev || (!receipt && w.approved!==rev.id)) return div("page wb-inbox",
    row(title("Post review"),div("space"),accounts),div("next",(!ctx.live || latest) && preview(latest),div("stack",sub(latest?.headline || "Choose a creative"),
      p(latest ? "Approve the current version in Studio to start a draft." : "Save and approve a version in Studio. Your post preview will appear here."),
      row(button("Open Studio",()=>go("studio"),"primary","image")))));
  const serial = w.revisions.filter(r=>r.direction===rev.direction).findIndex(r=>r.id===rev.id)+1;
  const record = receipt || w.draft;
  const initial = rev.headline + (margin ? "\n\nPocket notebooks for the whole team. Ask us about UK team orders.\n\nPocket the idea." : "");
  if (ui.post?.revision !== rev.id || receipt || ui.post?.saved !== JSON.stringify(record)) {
    ui.post = {revision:rev.id,network:record?.network || "linkedin",text:record?.text ?? initial,saved:JSON.stringify(record)};
  }
  const draft = ui.post;
  const payload = () => ({ revision:rev.id, network:draft.network, text:draft.text.trim() });
  const matches = () => w.draft && w.draft.revision===rev.id && w.draft.network===draft.network && w.draft.text===draft.text.trim();
  const copy = el("p",{class:"wb-caption",text:draft.text});
  const account = el("strong",{text:ctx.project.name});
  const origin = el("span",{class:"wb-connected"});
  function showOrigin() {
    const network = draft.network;
    origin.replaceChildren();
    if (network==="linkedin" || network==="tiktok") origin.append(el("img",{src:"/icons/tools/"+network+".svg",alt:""}));
    origin.append(networks[network]+(receipt ? " · Simulated" : " · Preview"));
  }
  showOrigin();
  const field = el("textarea",{"aria-label":"Post copy",rows:7,maxlength:10000,oninput:e=>{
    draft.text=e.target.value;
    copy.textContent=draft.text;
    update();
  }});
  field.value=draft.text;
  const action = button("",async()=>{
    const simulate = !ctx.live && matches();
    const ok = await act(simulate?"publish":"draft",payload());
    if (ok && !simulate) ctx.notice(ctx.live ? "Copy saved. Open the social draft to finish your post." : "Draft saved. Review your preview before simulating delivery.");
  },"primary");
  const handoff = ctx.live && button("Open social draft",async()=>{
    if (!receipt && !matches()) return;
    handoff.disabled = true;
    try {
      await ctx.openSocialDraft({...payload(),revision:rev});
    } catch (error) {
      if (handoff.isConnected) ctx.notice(error.message || "Couldn't open the social draft. Your saved copy is still here.");
    } finally { handoff.disabled = false; }
  },"primary","right");
  const length = mini("");
  function update(){
    length.textContent = draft.text.length.toLocaleString()+" characters";
    action.textContent = ctx.live ? "Save copy" : matches()?"Simulate delivery":"Save draft";
    action.disabled = !draft.text.trim();
    if (ctx.live) {
      handoff.hidden = !receipt && !matches();
      action.hidden = Boolean(matches());
      action.className = "wb-primary";
    }
  }
  update();
  const choose = select("Destination",networks,draft.network,value=>{
    draft.network=value;
    showOrigin();
    update();
  });
  const proof = div("proof",div("byline",account,origin),copy,preview(rev));
  return div("page wb-socials",
    row(title(receipt?"Simulated receipt":"Review post"),div("space"),accounts,button("Back to Studio",()=>go("studio"),"link","left")),
    div("social-grid",div("stack",mini("Direction "+rev.direction+" · v"+serial+(receipt?" · Simulated delivery":" · Approved")),
      sub(rev.headline),
      receipt ? [
        p("Simulated delivery to "+networks[receipt.network]+" on "+time(receipt.createdAt)+". Nothing was sent to a social account."),
        mini("Receipt "+receipt.id),
        receipt.result && p(receipt.result.placement + " · " + receipt.result.qualified + " qualified from " + receipt.result.leads + " leads in " + receipt.result.days + " days"),
        row(handoff,button("Review experiment",()=>gotoGrowth(ctx,"experiments"),ctx.live?"btn":"primary","trend")),
        w.verdict && p(w.verdict+" · "+w.finding)
      ] : [
        el("label",{class:"wb-field"},"Destination",choose),
        el("label",{class:"wb-field"},"Post copy",field),length,
        row(handoff,action,button("Ask in Chats",()=>ctx.ask("Review this social copy and suggest a new headline. "+draft.text.slice(0,5600)),"link","chat")),
        mini(ctx.live ? "The approved artwork goes with your copy. Choose an account in Socials before publishing." : "Local preview only. Delivery records a sample receipt. No post leaves this sandbox.")
      ]),proof));
}
