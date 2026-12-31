import { renderGrowth } from "./growth.js";
import { cleanView } from "./growth-report.js";
import { sourceKey } from "./growth-stream.js";
import { renderStudioBoard, posterSVG, posterPNG } from "./studio-board.js";
import { renderInbox, renderChats, renderSocials, skillList, skillIssue as previewIssue, agentName, fullCrew } from "./campaign.js";

const pages = { inbox: renderInbox, chats: renderChats, studio: renderStudioBoard, socials: renderSocials, growth: renderGrowth };
const labels = { inbox: "Inbox", chats: "Chats", studio: "Studio", socials: "Socials", growth: "Growth" };

const when = at => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Each project owns a snapshot and a scratchpad. Async results always belong to
// their starting project. Only committed snapshots can move between screens.
export function createWorkbenchUI(host) {
  const { $, el, icon, state, api, openSettings, renderTree, setSide, narrow } = host;
  const skillIssue = (id,lead) => previewIssue(id,lead,host.live);
  const sample = project => !host.live && project.name.startsWith("Margin Press");
  const entries = new Map();
  const mount = $("#workbench");
  const bar = el("header", { class: "top wb-top" });
  const content = el("div", { id: "wb-content" });
  const message = el("div", { class: "wb-notice", role: "status", hidden: true });
  mount.append(bar, content, message);
  const params = new URLSearchParams(location.search);
  const initialSnapshot = history.state;
  let project = state.projects.find(p => p.id === params.get("project")) || state.projects.find(sample) || state.projects.find(p => p.id === host.projectId) || state.projects[0];
  let active = "", timer, sheet;
  let studioSync = 0;
  // GET reads the project's local queue only. No connector refresh or provider call.
  const visibleProject = () => host.live && host.activeProject ? host.activeProject() || project : project;
  function waitingFor(p) {
    return (entry(p).waiting || 0) + host.rooms(p.id).filter(r=>r.pending && !r.archived && !r.done).length;
  }
  function rememberQueue(p, data) {
    if(!data || !Array.isArray(data.work) || (data.projectId && data.projectId!==p.id)) return;
    const claimed=new Set(data.work.map(w=>w.id));
    const waiting=data.work.filter(w=>w.status==="review" || w.status==="approved").length +
      (data.items || []).filter(i=>i.status!=="dismissed" && !claimed.has(i.id)).length;
    const r=entry(p);
    r.jobs=data.work.map(({id,title,status,roomId,source})=>({id,title,status,roomId,source}));
    if (r.waiting!==waiting) {
      r.waiting=waiting;
      if (visibleProject()?.id===p.id) host.updateInboxBadge?.(waitingFor(p),p);
    }
  }
  async function readQueue(p) {
    const r=entry(p);
    const marker=r.queueRead=Symbol();
    const data=await api("/api/project-inbox/"+encodeURIComponent(p.id));
    if (r.queueRead===marker) rememberQueue(p,data);
    return data;
  }
  function requestRooms(p) {
    const jobs=entry(p).jobs;
    return host.rooms(p.id).filter(room=>room.workId && !room.archived && !room.done &&
      (!jobs || jobs.some(job=>job.id===room.workId && job.roomId===room.id && job.status!=="done")));
  }
  function entry(p = project) {
    if (!entries.has(p.id)) entries.set(p.id, { ui: {}, pending: false, work: null, error: "" });
    return entries.get(p.id);
  }
  function notice(text) {
    clearTimeout(timer);
    message.textContent = text;
    message.hidden = false;
    timer = setTimeout(() => { message.hidden = true; }, 4300);
  }
  function path(p) { return "/api/workbench/" + encodeURIComponent(p.id); }
  async function load(p, force = false) {
    const r = entry(p);
    if (!force && r.work) return;
    if (r.fetching) return r.fetching;
    r.error = "";
    r.fetching = api(path(p)).then(work => {
      if (!r.work || work.version > r.work.version) {
        r.work = work;
        if (p === project) redraw();
      }
    }).catch(err => {
      r.error = err.message;
      if (p === project) { if (r.work) notice(r.error); else redraw(); }
    }).finally(() => { r.fetching = null; });
    return r.fetching;
  }
  // The native Studio uses the project’s saved revisions in its asset browser.
  // A previous project or repeated request must not repaint the active library.
  async function syncStudio(p) {
    if (active || !p?.id) return;
    const request = ++studioSync;
    project = p;
    await load(p, true);
    if (!active && project === p && request === studioSync) host.refreshAssets?.();
  }
  async function act(p, version, type, payload = {}) {
    const r = entry(p);
    if (r.pending || !r.work) return false;
    r.pending = true;
    try {
      const next = await api(path(p), { version, type, payload });
      if (next.version >= r.work.version) r.work = next;
      if (p !== project && !(host.live && visibleProject()?.id===p.id && type==="skills")) return false;
      redraw();
      return true;
    } catch (error) {
      if (error.status === 409) await load(p, true);
      if (p === project) {
        redraw();
        notice(error.message);
        const problem = $("#settings-content .wb-problem");
        if (problem) problem.textContent = error.message;
      }
      return false;
    } finally { r.pending = false; }
  }
  function updateURL(push = false) {
    const url = new URL(location.href);
    url.searchParams.delete("settings");
    url.searchParams.delete("view");
    url.searchParams.delete("source");
    if (active) {
      url.searchParams.set("tab", active);
      if (host.live && active === "chats") url.searchParams.set("view","draft");
      if (host.live && active === "studio") url.searchParams.set("view", "directions");
      if(host.live && active==="socials")url.searchParams.set("view","review");
      url.searchParams.set("project", project.id);
      url.hash = "";
    } else {
      url.searchParams.delete("tab");
      url.searchParams.delete("project");
      url.hash = state.roomId || "";
    }
    let snapshot = active ? {page:active, project:project.id} : null;
    if (active === "growth") {
      const {view="stream", source, stream, ad, leads, trend, sort} = entry().ui.growth || {};
      url.searchParams.set("view", cleanView(view));
      if (view==="stream" && sourceKey(source)!=="project") url.searchParams.set("source",source);
      snapshot.growth = {ad, leads, trend, sort, stream, source};
    }
    if (push && location.href !== url.href) history.pushState(snapshot, "", url);
    else history.replaceState(snapshot, "", url);
  }
  function readGrowthLocation(p, query, snapshot) {
    const values = snapshot?.project === p.id ? snapshot.growth : null;
    const view = cleanView(query.get("view") ?? "stream");
    const source = sourceKey(view==="stream" ? (query.get("source") ?? (host.live ? "auto" : "project")) : values?.source);
    entry(p).ui.growth = {...entry(p).ui.growth, ...values, view, source};
  }
  window.addEventListener("popstate", event => {
    const query = new URLSearchParams(location.search);
    const key = query.get("tab");
    const p = state.projects.find(item=>item.id === query.get("project"));
    if (host.live && key === "chats" && query.get("view")!=="draft") return host.native("chats",(p || project).id);
    if (host.live && key === "studio") {
      const target = p || project;
      if (query.get("view") !== "directions") return host.native("studio", target.id);
      content.scrollTop = 0;
      return go("studio", target);
    }
    if(host.live && key==="socials" && query.get("view")!=="review")return host.native("socials",(p || project).id);
    if (!Object.hasOwn(pages,key) || event.state?.page !== key) return;
    if (!p) return;
    if (key==="growth") readGrowthLocation(p, query, event.state);
    content.scrollTop = 0;
    go(key,p);
  });
  function leave() {
    sheet?.close();
    active = "";
    mount.hidden = true;
    $("#app").classList.remove("is-workbench");
    disposePage();
    content.replaceChildren();
    updateURL();
  }
  function go(key, p = project) {
    sheet?.close();
    if (key === "skills" || key === "connections" || key === "swarm") return openSettings(key);
    if (key === "accounts" || key === "tasks") return host.native(key === "tasks" ? "inbox" : "socials",p.id);
    if (key === "assets" || key === "gallery") return host.native("studio", p.id, key === "assets");
    if (!Object.hasOwn(pages, key)) return;
    if (!active || document.querySelector("dialog.settings-sheet[open]")) host.showPanel();
    const leavingGrowth = active === "growth" && (key!==active || p!==project);
    if (project !== p || active !== key) {
      message.hidden = true;
      content.scrollTop = 0;
    }
    if (key === "growth" && host.live) {
      const ui=entry(p).ui;
      if (active!==key || project!==p) {
        if (host.rooms(p.id).some(r=>r.workId)) void readQueue(p).then(()=>{
          if(active==="growth" && project===p && ui.connections && !content.contains(document.activeElement)) redraw();
        }).catch(()=>{});
      }
      ui.growth ??= {view:"stream", source:"auto"};
      if (active!==key || project!==p) delete ui.connections;
    }
    project = p;
    active = key;
    if (narrow()) setSide(false);
    $("#app").classList.add("is-workbench");
    mount.hidden = false;
    updateURL(leavingGrowth);
    redraw();
    if (!entry().work) return load(p);
    if (entry().work && !entry().pending) void load(p,true);
    if (key === "chats" && !narrow()) $("#wb-prompt")?.focus({ preventScroll: true });
  }
  function mode(value) {
    entry().ui.mode = value;
    go("chats");
  }
  function ask(text, focus = null) {
    if (active === "growth") entry().ui.skill = "";
    entry().ui.focus = focus;
    entry().ui.prompt = text;
    go("chats");
  }
  function modal(title, ...body) {
    sheet?.close();
    const dialog = el("dialog", { class: "wb-dialog", "aria-label": title },
      el("header", {}, el("h2", { text: title }),
        el("button", { class: "icon-btn", "aria-label": "Close", onclick: () => dialog.close() }, icon("x"))),
      ...body);
    document.body.append(dialog);
    sheet = dialog;
    dialog.addEventListener("close", () => { dialog.remove(); if (sheet === dialog) sheet = null; }, { once:true });
    dialog.addEventListener("click", e => {
      const b = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) dialog.close();
    });
    dialog.showModal();
    return dialog;
  }
  function context() {
    if(host.live) return desktopContext(visibleProject());
    const { work:w } = entry();
    if (!w) return;
    const selected = w.revisions.find(r => r.id === w.selected);
    const row = (title, text, key) => el("button", { class:"wb-context-row", onclick:() => {
      if (key==="growth") entry().ui.growth = {...entry().ui.growth,
        ...(title==="Baseline" && {ad:w.evidence.row.adId}),
        view:["Decision","Placement"].includes(title) ? "experiments" : "performance"};
      go(key);
    } },
      el("strong",{text:title}), el("span",{text}), icon("right",13));
    modal(project.name,
      el("div", {class:"wb-context"},
        el("p",{text:w.brief || "The next Studio brief will appear here. All five views share this project."}),
        row("Report", (w.imported ? "CSV" : w.rows.length ? "Sample" : "Empty") + " · " + w.rows.length + " ads" + (w.crm && w.rows.some(r=>r.qualified!=null) ? " · CRM" : ""), "growth"),
        w.evidence && row("Baseline",w.evidence.row.adId + (w.evidence.stale ? " · Report changed" : " · Saved snapshot"),"growth"),
        row("Creative", selected?.headline || "No saved revision", "studio"),
        row("Delivery", w.receipt ? "Simulated · " + w.receipt.network : w.draft ? "Draft" : w.approved ? "Approved for draft" : "Awaiting approval", "socials"),
        row("Decision", w.verdict || "Open", "growth"),
        w.receipt?.result && row("Placement",w.receipt.result.placement+" · "+w.receipt.result.qualified+" qualified","growth"),
        row("Permissions","Local preview · £0 spent", "connections"),
        row("Skills", skillList(w).filter(s => !w.skills.includes(s[0]) && !skillIssue(s[0],entry().ui.crew?.[0] || w.crew?.[0] || "codex")).length + " available", "skills"),
        w.finding && el("p",{text:w.finding}),
        el("h3",{text:"Activity"}),
        w.log.length ? [...w.log].reverse().map(event => el("div",{class:"wb-log"},el("span",{text:event.label}),el("time",{text:when(event.at)}))) :
          el("p",{text:"Changes to this project will appear here."})));
  }
  function desktopContext(p) {
    if (!p) return;
    const r=entry(p), body=el("div",{class:"wb-context live-context"});
    const dialog=modal(p.name,body);
    const row=(label,detail,run)=>el("button",{class:"wb-context-row",onclick:()=>{dialog.close();run()}},
      el("strong",{text:label}),el("span",{text:detail}),icon("right",13));
    const section=title=>el("h3",{text:title});
    const inbox=el("div",{}, "Reading requests…"), sources=el("div",{}, "Reading saved reports…");
    body.append(section("Requests"),inbox,section("Growth"),sources,section("Workspace"),
      row("Studio","Project files and versions",()=>host.native("studio",p.id)),
      row("Socials","Drafts and delivery",()=>host.native("socials",p.id)),
      row("Connections","Accounts and access",()=>openSettings("connections")),
      row("Skills","Project instructions",()=>openSettings("skills")));
    const showError=(node,again)=>{if(dialog.open)node.replaceChildren(el("button",{class:"wb-link",text:"Unavailable · Retry",onclick:again}))};
    function requests() {
      readQueue(p).then(()=>{
        if(!dialog.open)return;
        const jobs=(r.jobs||[]).filter(j=>j.status!=="done").slice(0,4);
        inbox.replaceChildren(...jobs.map(j=>row(j.title,({review:"Review reply",approved:"Approved"})[j.status]||"In progress",()=>{
          entry(p).ui.showWork={id:j.id}; go("inbox",p);
        })),row("Open Inbox",waitingFor(p) ? waitingFor(p)+" need you" : "View requests",()=>go("inbox",p)));
      }).catch(()=>showError(inbox,requests));
    }
    function reports() {
      api("/api/growth-data/"+encodeURIComponent(p.id)).then(({reports=[],pending=[]})=>{
        if(!dialog.open)return;
        const cards=[...reports,...pending].map(item=>row(item.name,item.problem?"Check connection":item.report?item.label||"Open report":"Build report",()=>{
          r.ui.growth={view:"stream",source:"api-"+item.id};go("growth",p);
        }));
        sources.replaceChildren(...(cards.length?cards:[row("Connect a source","Set up reporting",()=>openSettings("connections"))]));
      }).catch(()=>showError(sources,reports));
    }
    requests(); reports();
  }
  function connectLinkedIn() {
    go("connections");
    const search = document.querySelector(".ct-find input");
    const filter = document.querySelector(".ct-find select");
    if (filter) filter.selectedIndex = 0;
    if (search) {
      search.value = "LinkedIn";
      search.dispatchEvent(new Event("input"));
      search.focus();
    }
  }
  function selectSkill() {
    const { ui, work } = entry();
    const lead = ui.crew?.[0] || work.crew?.[0] || "codex";
    const items = skillList(work).filter(([id]) => !work.skills.includes(id));
    const pick = id => {
      ui.skill = id;
      sheet.close();
      if (active !== "chats") {
        const d = ui.board?.drafts[ui.board?.direction];
        const prompt = {
          performance: "Compare the cost of qualified leads for this test.",
          visibility: "Which buyer questions are missing from the search results?",
          "follow-up": "What is the next test after our previous decision?",
          linkedin: "Suggest LinkedIn copy for this creative.",
        }[id] || "Suggest one new headline while keeping the offer and audience fixed.";
        ask(prompt + (d ? " Direction " + d.direction + " · " + d.shape + " · “" + d.headline + "”" : ""),d ? {direction:d.direction} : null);
      } else redraw();
    };
    modal("Use a skill", el("div", {class:"wb-context"},
      el("p",{text:host.live ? "Add instructions to the draft · " + project.name : "Preview with " + agentName(lead) + " · " + project.name}),
      [["","No skill","Use only the project context."],...items].map(([id, name, sub]) => {
        const issue = skillIssue(id,lead);
        const linked = id === "linkedin";
        return el("button", { class:"wb-choice", onclick:() => issue ? linked ? connectLinkedIn() : pickAlternative(id) : pick(id) },
          el("span", {}, el("strong",{text:name}), el("small",{text:issue || sub})), issue ? icon("right") : (ui.skill || "") === id && icon("check"));
      }),
      el("button",{class:"wb-link",text:"Manage skills",onclick:()=>go("skills")})));
    function pickAlternative(id) {
      const people = ui.crew ||= fullCrew(work.crew);
      const position = people.indexOf("codex");
      [people[0], people[position]] = [people[position],people[0]];
      pick(id);
      notice("Switched the lead to Codex for this sample skill.");
    }
  }
  function skills() {
    const root = el("section",{class:"wb-skills"});
    const p = visibleProject();
    async function retry() {
      root.textContent="Loading skills…";
      await load(p);
      draw();
    }
    function draw() {
      const {work:w, ui, error} = entry(p);
      if (!w) {
        if (error) root.replaceChildren(el("p",{text:error}),el("button",{class:"wb-btn",text:"Retry",onclick:retry}));
        else void retry();
        return;
      }
      const lead = ui.crew?.[0] || w.crew?.[0] || "codex";
      const problem = el("div",{class:"wb-problem",role:"status"});
      const toggles = skillList(w).map(([id, name, sub]) => {
        const enabled = !w.skills.includes(id);
        const issue = skillIssue(id,lead);
        const change = async e => {
          const disabled = enabled ? [...w.skills,id] : w.skills.filter(x => x !== id);
          e.currentTarget.disabled = true;
          await act(p,w.version,"skills",{disabled});
          draw();
          root.querySelector(".wb-problem").textContent = problem.textContent;
        };
        return el("div",{class:"wb-choice"},
          el("label",{for:"wb-skill-"+id},el("strong",{text:name}),el("small",{text: issue || sub})),
          el("div",{class:"wb-connected"},
            host.live && enabled && !issue && el("button",{class:"wb-link",text:"Use",title:"Add instructions to a chat draft in "+p.name,
              onclick:async()=>{
                if(visibleProject()?.id!==p.id)return;
                try { await host.useSkill(p.id,sub); }
                catch(err){problem.textContent=err.message}
              }}),
            !host.live && id==="linkedin" && el("button",{class:"wb-link",onclick:connectLinkedIn},
              el("img",{src:"/icons/tools/linkedin.svg",alt:"LinkedIn"}),issue ? "Set up" : "Manage"),
            el("input",{id:"wb-skill-"+id,type:"checkbox",role:"switch",checked:enabled,onchange:change,"aria-label":name})));
      });
      const workflow = el("details",{},el("summary",{text:"Campaign review workflow"}),
        el("p",{text:"Compare lead quality → choose a creative → approve a revision → review the post → record the outcome. Each step waits for you."}),
        el("small",{text:"Requires a project report and a reviewer. Reusing the steps copies no data, account settings or approvals."}),
        el("div",{class:"wb-row"},
          el("button",{class:"wb-btn",text:w.workflow?"Remove workflow":"Save workflow",onclick:async()=>{
            await act(p,w.version,"workflow",{enabled:!w.workflow});draw();
          }}),
          w.workflow && el("button",{class:"wb-btn",text:"Use in project…",onclick:()=>{
            const choose = el("select",{class:"wb-target","aria-label":"Destination project"},
              state.projects.map(q=>el("option",{text:q.name,value:q.id,selected:q.id===p.id})));
            const start = el("button",{class:"wb-primary",text:"Start review",onclick:()=>{
              const dest = state.projects.find(q=>q.id===choose.value);
              if (!dest) return;
              const target = entry(dest);
              target.ui.growth = { ...target.ui.growth, view:"performance" };
              go("growth",dest);
            }});
            workflow.append(el("div",{class:"wb-row"},choose,start));
            workflow.querySelector("button:nth-child(2)").disabled = true;
          }})));
      root.replaceChildren(el("h3",{text:p.name}),
        el("p",{text:host.live ? "Add reusable instructions to chat drafts from this project. You can edit them before sending." : "Choose the skills available in Chats and Studio. These local examples use simulated agent capabilities and connections."}),
        problem, ...toggles, workflow);
    }
    draw();
    return root;
  }
  async function fromGallery(p,text) {
    await go("studio",p);
    const {work} = entry(p);
    if (!work || p!==project || active!=="studio") return false;
    if (!text) return true;
    return act(p,work.version,"brief",{direction:work.direction,text});
  }
  function assets(p) {
    if (!p) return [];
    const revisions = entry(p).work?.revisions || [];
    const counts = {};
    return revisions.map(r => {
      const count = counts[r.direction] = (counts[r.direction] || 0) + 1;
      return { revisionId:r.id, name:r.headline, kind:"picture", model:"Studio · "+r.direction+" v"+count+" · "+r.shape };
    }).reverse();
  }
  function artURL(p, id) {
    const rev = entry(p).work?.revisions.find(r=>r.id===id);
    return rev && "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(posterSVG(rev.direction,rev,rev.shape,sample(p)?null:p.name));
  }
  function previewRevision(p,id) {
    const {work,ui} = entry(p);
    const rev = work?.revisions.find(r=>r.id===id);
    if (!rev) return;
    // Viewing an asset must never select it for publication.
    ui.previewRevision = rev.id;
    go("studio",p);
  }
  function side() {
    const current = entry().work;
    function projectLabel(p) {
      const name = p.name.split(" · ")[0];
      return state.projects.some(q=>q.id!==p.id && q.name.split(" · ")[0]===name) ? p.name : name;
    }
    function selectProject(p) {
      const ui = entry(p).ui.growth;
      if (active==="growth" && ui?.view==="stream" && ["local","archive"].includes(ui.source)) {
        ui.source = "project";
        ui.stream = {};
      }
      go(active,p);
    }
    const more = {inbox:"Tasks & reminders",chats:"All chats",socials:"Accounts & drafts"};
    return el("div",{class:"wb-side"},
      el("p",{class:"tree-label",text:"Projects"}),
      state.projects.map(p => el("button",{class:"wb-project",onclick:()=>selectProject(p),"aria-current":p.id===project.id ? "true":"false"},
        host.badge(p) || icon("folder",16), el("span",{text:projectLabel(p),title:p.name}))),
      active === "chats" && state.rooms.filter(r=>r.project===project.id && !r.chief && r.count && !r.done).slice(0,5).map(r=>
        el("button",{class:"wb-project wb-room",onclick:()=>host.openRoom(r.id)},icon("chat",13),el("span",{text:r.name}))),
      !(host.live && active==="inbox") && current && more[active] && el("button",{class:"wb-project wb-more",onclick:()=>host.native(active,project.id)},icon("rows",14),more[active]));
  }
  function disposePage() {
    content.firstElementChild?.dispose?.();
  }
  function redraw() {
    if (!active) return;
    disposePage();
    const p = project;
    const { work, ui, error } = entry();
    const view = active;
    if (host.live && view==="socials" && work &&
        (!work.selected || work.approved!==work.selected || !work.revisions.some(r=>r.id===work.selected)))return host.native("socials",p.id);
    renderTree();
    bar.replaceChildren(
      el("button",{class:"icon-btn wb-sidebar","aria-label":"Show sidebar",onclick:()=>setSide(true)},icon("side")),
      el("strong",{text:labels[view]}),el("span",{class:"wb-slash",text:"/"}),
      el("span",{class:"wb-saved-scope",text:"Saved reports"}),
      el("label",{class:"wb-switch"},el("span",{text:p.name}),icon("down",12),
        el("select",{"aria-label":"Project",onchange:e=>go(view,state.projects.find(q=>q.id===e.target.value))},
          state.projects.map(q=>el("option",{text:q.name,value:q.id,selected:p.id===q.id})))),
      el("div",{class:"wb-space"}),
      el("span",{class:"wb-sample",text:host.live?"Desktop":"Sandbox",title:host.live?"Local desktop workspace":"Local project data · simulated agents and delivery"}),
      el("button",{class:"wb-link",onclick:context,disabled:!work,"aria-label":"Project context"},icon("canvas",16),el("span",{text:"Context"})),
      el("button",{class:"icon-btn","aria-label":"Settings",title:"Settings",onclick:()=>openSettings()},icon("sliders",16)));
    if (!work) {
      content.replaceChildren(el("div",{class:"wb-page"},error || "Loading project…",
        error && el("button",{class:"wb-btn",text:"Retry",onclick:()=>load(p)})));
      return;
    }
    if (skillIssue(ui.skill,ui.crew?.[0] || work.crew?.[0] || "codex") || work.skills.includes(ui.skill) || !skillList(work).some(([id])=>id===ui.skill)) ui.skill = "";
    const ctx = { el, icon, mark:host.mark, project:p, work, ui, view, margin:sample(p), notice, modal,
      modelContext:{state,api,defaults:host.modelDefaults?.() || {}},
      roster:Object.fromEntries([...state.agents.values()].map(a=>[a.id,a.name])),
      configureAgents:()=>openSettings("agents"), prepareStudio:text=>host.prepareStudio(p.id,text),
      live:host.live, rooms:host.rooms(p.id), openRoom:host.openRoom,
      openWorkRoom:(item,room)=>host.openWorkRoom(p.id,item,room),
      openChatDraft:({skill,...options}) => {
        const instruction = skillList(work).find(([id])=>id===skill)?.[2];
        const focus = ui.focus;
        const selected = work.rows.find(r=>r.adId === focus?.adId && r.direction === focus?.direction);
        if (focus?.adId && !selected) throw new Error("This ad changed. Select it again in Growth.");
        const evidence = selected && ("Selected ad " + selected.adId + " · Direction " + selected.direction +
          " · Spend £" + selected.spend.toFixed(2) + " · Leads " + selected.leads +
          (work.crm && selected.qualified != null ? " · Qualified " + selected.qualified : ""));
        return host.openChatDraft(p.id,{...options,instruction:[instruction,evidence].filter(Boolean).join("\n")});
      },
      async openSocialDraft(options) {
        const src = artURL(p,options.revision.id);
        if (!src) throw new Error("Reopen this version in Studio before saving the post.");
        const signature = JSON.stringify([options.revision.id,options.network,options.text]);
        const ui = entry(p).ui;
        if (ui.exportArt?.src !== src) ui.exportArt = {src, id:crypto.randomUUID()};
        if (ui.handoff?.signature !== signature) ui.handoff = {signature,id:crypto.randomUUID()};
        const art = ui.exportArt, requestId = ui.handoff.id;
        const png = art.png ??= await posterPNG(src);
        if (project.id !== p.id || active !== "socials") return;
        return host.openSocialDraft(p.id,{...options,png,exportId:art.id,requestId});
      },
      configure:host.configure, projects:state.projects.map(({id,name})=>({id,name})),
      inbox:async (body,target=p.id)=>{
        const data=await api("/api/project-inbox/"+encodeURIComponent(target),body);
        if(target===p.id && host.live) {entry(p).queueRead=null;rememberQueue(p,data)}
        return data;
      },
      requestRooms:host.live ? requestRooms(p) : [],
      readReports:()=>api("/api/growth-data/"+encodeURIComponent(p.id)),
      linkedIn:account=>api("/api/socials-linkedin?fresh=1&account="+encodeURIComponent(account || "")),
      socialResults:()=>api("/api/projects/"+encodeURIComponent(p.id)+"/social-results"),
      experiments:body=>api("/api/projects/"+encodeURIComponent(p.id)+"/experiments",body),
      reportOptions:(id,bindingId)=>api("/api/integrations/"+encodeURIComponent(p.id),{action:"report-options",id,bindingId}),
      buildReport:(id,config,bindingId)=>api("/api/integrations/"+encodeURIComponent(p.id),{action:"build-report",id,bindingId,values:{config}}).finally(()=>host.reportsChanged?.(p)),
      syncReport:(id,bindingId)=>api("/api/integrations/"+encodeURIComponent(p.id),{action:"refresh",id,bindingId}).finally(()=>host.reportsChanged?.(p)),
      growthSources:()=>api("/api/growth-sources"),
      growthLocation:push=>{ if (active==="growth" && p===project) updateURL(push); },
      go, ask, askReport: async (text,roomId)=>{
        if(!host.live)return ask(text);
        if(p!==project || active!=="growth" || ui.openingDraft)return;
        ui.openingDraft=true;
        try {
          if (roomId) {
            const data=await readQueue(p);
            if(p!==project || active!=="growth") return;
            const room=requestRooms(p).find(room=>room.id===roomId);
            if(!room || !data.work?.some(w=>w.id===room.workId && w.roomId===roomId && w.status!=="done"))
              throw new Error("This request has changed. Reopen it in Inbox or start a new chat.");
            await host.appendEvidence(p.id,room,text);
          } else await host.openChatDraft(p.id,{text,mode:"one",crew:[]});
        } catch(error) {
          if(p===project && active==="growth")notice(error.message);
        } finally {ui.openingDraft=false}
      }, selectSkill, refresh:redraw, act:(type,payload)=>act(p,work.version,type,payload),
      art:(direction,revision,shape="4:5")=>el("img",{
        src:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(posterSVG(direction,revision,shape,sample(p) ? null : p.name)),
        alt:revision?.headline || "Direction " + direction, draggable:"false",
      }) };
    content.replaceChildren(pages[view](ctx));
  }
  window.addEventListener("abracadabra-preview-tools",redraw);
  window.addEventListener("focus",() => {
    if (active && !entry().pending && !document.querySelector("dialog[open]")) void load(project,true);
  });
  return {
    get active() { return active; }, get project() { return project; },
    get waiting() { if(host.live)return waitingFor(visibleProject()); const w = entry().work; return Number(Boolean(w?.request==="new" || (w?.selected && !w.approved && !w.receipt) || w?.receipt?.result?.needsReview)); },
    async checkInbox(p) {
      if(!host.live || !p?.id || entry(p).checking) return;
      entry(p).checking=true;
      try { await readQueue(p); } catch {} finally {entry(p).checking=false}
    },
    invalidate(p) {
      if (!p)return;
      delete entry(p).ui.connections;
      if (active==="growth" && project.id===p.id) redraw();
    },
    report(p,id) {
      const ui=entry(p).ui;
      delete ui.connections;
      ui.growth={view:"stream",source:"api-"+id};
      go("growth",p);
    },
    openWork(projectId,id,options={}) {
      const p = state.projects.find(item=>item.id===projectId);
      if (!p) return;
      entry(p).ui.showWork = {id,...options};
      go("inbox",p);
    },
    refreshInbox() {
      if (!host.live) return;
      // Approval events can change the count without changing the queue or rebuilding the sidebar.
      const p = visibleProject();
      if (p?.id) host.updateInboxBadge?.(waitingFor(p),p);
      if (active !== "inbox") return;
      const queue = content.querySelector(".pi-inbox");
      if (queue?.getAttribute("aria-busy")==="true" || queue?.querySelector("details[open],textarea:focus") || sheet?.open) return;
      redraw();
    },
    go, leave, side, skills, context, mode, assets, artURL, previewRevision, fromGallery, syncStudio,
    async start(roomLink) {
      const tab = params.get("tab");
      if (host.live && tab === "chats" && params.get("view") !== "draft") return host.native("chats",project.id);
      if (host.live && !tab && !roomLink && !params.has("project")) {
        renderTree();
        return load(project);
      }
      if (host.live && tab === "studio" && params.get("view") !== "directions") return host.native("studio", project.id);
      if(host.live && tab==="socials" && params.get("view")!=="review")return host.native("socials",project.id);
      if (project && (!tab || tab === "growth")) readGrowthLocation(project,params,initialSnapshot);
      if (!roomLink || Object.hasOwn(pages,tab)) await go(Object.hasOwn(pages,tab) ? tab : "growth");
      else { renderTree(); await load(project); }
    }
  };
}
