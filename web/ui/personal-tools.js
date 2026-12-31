// Both desktop shells use the same project selection, review and run logic.
// A request can finish after its project has been closed or its version revoked.
import {editSchedule} from "./draft-schedules.js";
export function createPersonalTools({
  $,el,api,icon,panelShell,state,projectForTools,notifyCount,flash,loadStudio,copyText,
  openToolUi,proposeTool,openConnections,
}) {
  let projectId="", generation=0, request=0, pending=false, error="", list=[], opened="", review=null, confirmation="";
  let scheduling;
  const drafts=new Map(), results=new Map(), values=new Map();
  const selected=()=>projectForTools()?.id||"";
  const valid=(project,stamp)=>project===projectId && project===selected() && stamp===generation;
  const keyFor=t=>JSON.stringify([projectId,t.id,t.version||"builtin",t.approved,t.agentAccess,t.approvalId]);
  const help=(text,role)=>el("p",{class:"help",text,role});
  const button=(text,onclick,options={})=>el("button",{type:"button",class:"btn",text,onclick,...options});
  const row=(...items)=>el("div",{class:"row tool-actions"},...items);
  const paint=()=>{ if(state.panel==="tools") renderToolsPanel(); };
  const nameOf=t=>t.kind==="ui"?"HTML app":t.runtime==="python3"?"Python":"Node";
  const short=v=>v.slice(0,8);
  function refreshScope() {
    const next=selected();
    if(next===projectId) return;
    scheduling?.abort();
    generation++; request++;
    projectId=next;
    pending=false; error=""; list=[]; opened=""; confirmation=""; review=null;
    values.clear(); results.clear(); notifyCount(list);
  }
  function replaceList(next) {
    const previous=list.find(t=>t.id===opened), active=next.find(t=>t.id===opened);
    if(previous && (!active || keyFor(previous)!==keyFor(active))) { scheduling?.abort(); review=null; confirmation=""; }
    list=next;
    const keep=new Set(list.map(keyFor));
    for(const cache of [values,results]) for(const key of cache.keys()) if(!keep.has(key)) cache.delete(key);
    notifyCount(list);
  }
  async function loadTools() {
    refreshScope();
    if(!projectId) return;
    const project=projectId, stamp=generation, ticket=++request;
    pending=true;
    try {
      const data=await api("/api/tools?project="+encodeURIComponent(project));
      if(!valid(project,stamp) || ticket!==request) return;
      replaceList(data.tools); error="";
    } catch(err) {
      if(!valid(project,stamp)||ticket!==request) return;
      error=err.message; replaceList([]);
    } finally {
      if(valid(project,stamp)&&ticket===request) { pending=false; paint(); }
    }
  }

  function card(tool,project) {
    const isOpen=opened===tool.id;
    const stamp=generation,key=keyFor(tool);
    const current=()=>valid(project.id,stamp) && list.some(t=>keyFor(t)===key);
    const context={project:project.id,id:tool.id,version:tool.version,current:tool.version};
    const saved=values.get(key)||{};
    const result=results.get(key);
    const busy=result?.running;
    async function weekly() {
      if(!current() || scheduling) return;
      const controller=new AbortController();
      scheduling=controller;
      try {
        await editSchedule({el,api,flash,project,tool,inspect,signal:controller.signal,
          current:()=>current() && state.panel==="tools" && opened===tool.id,
          inputs:Object.fromEntries(tool.inputs.map(i=>[i.id,saved[i.id]??i.default??""]))});
      } finally {
        if(scheduling===controller) scheduling=undefined;
      }
    }
    async function run() {
      if(!current() || results.get(key)?.running) return;
      const inputs=Object.fromEntries(tool.inputs.map(i=>[i.id,saved[i.id]??i.default??""]));
      results.set(key,{running:true}); paint();
      try {
        const res=await api("/api/tools/run",{...context,inputs});
        if(!current()) return;
        results.set(key,res);
        if(res.files?.length) void loadStudio?.();
        if(res.kind==="ui" && state.panel==="tools" && opened===tool.id)
          openToolUi?.({...tool,url:res.url},project);
      } catch(err) {
        if(!current()) return;
        results.set(key,{error:err.message});
      }
      if(current()&&opened===tool.id) paint();
    }
    async function inspect(version=tool.version) {
      if(!current()) return;
      const ticket=review={loading:true};
      confirmation=""; paint();
      try {
        const details=await api("/api/tools/inspect",{...context,version});
        if(!current() || review!==ticket) return;
        review={...details,agents:version===tool.version && tool.agentAccess};
      } catch(err) {
        if(!current() || review!==ticket) return;
        review={error:err.message};
      }
      paint();
    }
    async function change(action,button) {
      if(!current()) return;
      button.disabled=true;
      try {
        const res=await api("/api/tools/"+action,{...context,...action==="approve"?
          {version:review.tool.version,current:review.current,access:review.access,agents:review.agents}:{}});
        if(!valid(project.id,stamp)) return;
        if(opened===tool.id) {
          review=null; confirmation="";
          if(action==="remove") opened="";
        }
        request++;pending=false;
        replaceList(res.tools);paint();
        if(action==="share") flash("Version available for review in other projects.");
        if(action==="unshare") flash("Sharing stopped. Projects that adopted their own copies keep them.");
      } catch(err) {
        if(valid(project.id,stamp)) { flash(err.message); button.disabled=false; }
      }
    }
    function reviewPanel() {
      if(review.loading) return help("Opening source…","status");
      if(review.error) return row(help(review.error,"alert"),button("Retry",()=>inspect()));
      const details=review, candidate=details.tool, previous=candidate.version!==tool.version;
      const chooser=details.history.length>1 ? el("select",{class:"tool-revisions","aria-label":"Version to review",
        onchange:e=>inspect(e.currentTarget.value)},details.history.map(({version,updatedAt},i)=>
          el("option",{value:version,selected:version===candidate.version,
            text:(i?"Earlier":"Current")+" · "+short(version)+(updatedAt?" · "+new Date(updatedAt).toLocaleDateString():"")}))) : null;
      return el("section",{class:"tool-review","aria-label":"Review "+candidate.name},
        chooser,el("strong",{text:(previous ? "Restore " + candidate.name + " · " : "")+nameOf(candidate)+" · "+short(candidate.version)+" · "+project.name}),
        help(candidate.kind==="ui"?"Self-contained HTML in an isolated viewer. No remote resources or report data.":
          "Runs on this Mac with named inputs only. No network, project files or file writes."),
        candidate.inputs.length?help("Inputs · "+candidate.inputs.map(i=>i.id+" ("+i.type+")"+(i.default?" = "+i.default:"")).join(", ")):null,
        details.scopes.map(s=>el("div",{class:"tool-access"},
          el("b",{text:s.provider+" · "+(s.available?s.label:"Needs a report")}),
          help("Daily read · "+s.fields.join(", ")+(s.available?" · "+new Date(s.syncedAt).toLocaleDateString():"")))),
        !details.ready ? row(help("Connect the missing account and sync the requested daily fields."),openConnections&&button("Connections",openConnections),button("Check again",()=>inspect(candidate.version))):null,
        el("pre",{tabindex:0,"aria-label":"Tool source",text:candidate.code}),
        el("label",{class:"tool-grant"},el("input",{type:"checkbox",checked:details.agents,
          onchange:e=>{details.agents=e.currentTarget.checked;}}),"Allow agents in "+project.name+" to run this version"),
        row(button(previous?"Restore and approve":"Approve version",e=>change("approve",e.currentTarget),
          {class:"btn btn-you",disabled:!details.ready,"data-tool-approve":true}),
          button("Cancel",()=>{review=null; paint();})));
    }
    function field(input) {
      const value=saved[input.id]??input.default??"";
      const change=e=>{
        if(current()) {saved[input.id]=e.currentTarget.value; values.set(key,saved);}
      };
      const opts={"data-tool-input":input.id,placeholder:input.placeholder||"",oninput:change};
      const node=input.type==="select" ? el("select",{...opts,onchange:change},
        !input.options?.includes(value)?el("option",{value:"",disabled:true,text:"Choose an option"}):null,
        (input.options||[]).map(v=>el("option",{value:v,text:v}))) :
        input.type==="textarea"?el("textarea",opts):el("input",{...opts,type:input.type==="number"?"number":"text"});
      node.value=value;
      return el("label",{class:"tool-field"},el("span",{text:input.label}),node);
    }
    function output() {
      if(result?.error) return help(result.error,"alert");
      if(!result?.output || tool.kind==="ui") return null;
      return el("div",{class:"tool-out","aria-live":"polite"},el("pre",{text:result.output}),row(
        button("Copy",e=>copyText(result.output,e.currentTarget)),
        result.posts?.length?button("Draft first post",async e=>{
          if(!current()) return;
          const btn=e.currentTarget; btn.disabled=true;
          try {
            await api("/api/socials-posts",{project:project.id,text:result.posts[0],to:[],media:[]});
            btn.textContent="Draft saved";
          } catch(err) {btn.disabled=false; if(current()) flash(err.message);}
        }):null));
    }
    const approved=tool.builtin || tool.approved;
    const status=tool.builtin?"Built-in":!approved?"Review required":tool.agentAccess?"You & agents":"Only you";
    const toggle=action=>()=>{confirmation=action;paint();};
    return el("li",{class:isOpen?"tool-row is-open":"tool-row","data-tool":tool.id},
      el("div",{class:"tool-head"},el("button",{type:"button",class:"tool-meta","aria-expanded":String(isOpen),
        onclick:()=>{opened=isOpen?"":tool.id;review=null;confirmation="";paint();}},
        el("div",{class:"tool-title-line"},el("b",{text:tool.name}),el("span",{class:"tool-tag",text:status}),icon(isOpen?"down":"right",12)),
        tool.description?el("p",{class:"tool-desc",text:tool.description}):null)),
      isOpen?el("div",{class:"tool-form"},
        !tool.builtin && !review ? help(nameOf(tool)+" · "+short(tool.version)+" · "+project.name):null,
        review?reviewPanel():[
          approved && tool.kind!=="ui"?el("div",{class:"tool-form"},tool.inputs.map(field)):null,
          !tool.builtin && tool.connections.length ? help("Reads daily fields · "+tool.connections.map(c=>c.provider+" ("+c.fields.join(", ")+")").join(", ")):null,
          row(approved?button(busy?"Running…":tool.kind==="ui"?"Open app":"Run",run,
            {class:"btn btn-you tool-run-btn",disabled:busy}):null,
            !tool.builtin && (tool.kind==="script" || tool.versionCount>1) ?
              button("Weekly draft",weekly,{disabled:busy,"data-tool-schedule":true}):null,
            !tool.builtin?button(approved?"Review versions":"Review & approve",()=>inspect(),
              {class:approved?"btn":"btn btn-you","data-tool-review":true}):null),
          output(),
          !tool.builtin && !confirmation ? row(
            approved?button("Revoke",e=>change("revoke",e.currentTarget),{class:"link-btn"}):null,
            tool.shared?button("Stop sharing "+short(tool.shared),e=>change("unshare",e.currentTarget),{class:"link-btn"}):
              approved?button("Share version",toggle("share"),{class:"link-btn"}):null,
            button("Remove",toggle("remove"),{class:"link-btn"})):null,
          confirmation?el("div",{class:"tool-access"},help(confirmation==="share"?
            "Share this source and its defaults with your other projects? Each project must approve its own access. Check the code for private details first.":
            "Remove from "+project.name+"? Access will stop. Saved versions stay on this Mac."),
            row(button(confirmation==="share"?"Share definition":"Remove from project",e=>change(confirmation,e.currentTarget)),button("Cancel",toggle("")))):null,
        ]):null);
  }

  function renderToolsPanel() {
    refreshScope();
    const project=projectForTools();
    if(!project) return panelShell("Tools",help("Choose a project to see its tools."));
    if(!list.length&&!error&&!pending) void loadTools();
    const drafting=drafts.has(project.id);
    const prepare=async event=>{
      const idea=drafts.get(project.id)?.trim();
      if(!idea) return flash("Describe the tool first.");
      if(selected()!==project.id) return;
      const btn=event.currentTarget;btn.disabled=true;
      const prompt="Propose a reusable tool with tools_create for my review in this project. Use a self-contained HTML app or an isolated Node or Python script with typed inputs via JSON on stdin. No file or network access. Use tools_list to discover available numeric reports. Declare only the provider and fields needed. Wait for my approval before running.\n\n"+idea;
      try {
        if(await proposeTool(prompt,project)!==false) drafts.delete(project.id);
      } catch(err) {if(selected()===project.id) flash(err.message);}
      btn.disabled=false;
    };
    const field=drafting?el("textarea",{id:"tool-build-input",class:"area",placeholder:"What should this tool do?",
      oninput:e=>drafts.set(project.id,e.currentTarget.value)}):null;
    if(field) field.value=drafts.get(project.id);
    panelShell("Tools",el("div",{class:"field tool-intro"},
      help(project.name+" · New versions need your approval before they can run."),
      drafting?el("div",{class:"tool-build-box"},field,row(
        button("Prepare in chat",prepare,{class:"btn btn-you",id:"tool-build-go"}),
        button("Cancel",()=>{drafts.delete(project.id);paint();}))) :
        button("Build a tool",()=>{drafts.set(project.id,"");paint();$("#tool-build-input")?.focus();},{class:opened?"btn":"btn btn-you",id:"tool-build-open"})),
      el("div",{class:"field"},error?row(help(error,"alert"),button("Retry",loadTools)):null,
        el("h3",{text:pending&&!list.length?"Loading…":"Available ("+list.length+")"}),
        el("ul",{class:"tool-list",id:"tool-list"},list.map(t=>card(t,project)))));
  }
  return {loadTools,onToolsEvent:()=>void loadTools(),renderToolsPanel};
}
