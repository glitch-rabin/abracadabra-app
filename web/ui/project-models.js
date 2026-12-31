import { ready, setPick } from "./crew.js";
import { levelName, modelLine, statusWord, remaining, usageRows } from "./crew-picker.js";

function availableEffort(agent, pick, list) {
  const id = pick.model === "auto" ? list?.own || list?.current : pick.model;
  const model = list?.models?.find(m => m.id === id);
  const known = Array.isArray(model?.efforts);
  const levels = known ? model.efforts : agent.efforts || [];
  const initial = known ? model.startsAt : agent.effort;
  const preferred = pick.effort || agent.effort || initial;
  return {levels, current:levels.some(l => l.id === preferred) ? preferred : initial};
}

// Project seats have a fixed order. The shared picker edits the seat that opened it.
// Use the native agent catalogue, pick format, icons and labels throughout.
export function projectModels(ctx, crew, n, names) {
  const {el, icon, mark, ui, modelContext:{state, api, defaults}} = ctx;
  ui.picks ??= {...defaults};
  const panel = el("div",{id:"pm-choices",class:"pm-picker crew-pop glass-pop",popover:"auto",role:"dialog"});
  const plan = el("div",{class:"pm-plan"});
  const columns = el("div",{class:"crew-cols"});
  panel.append(columns,plan);
  const open = () => panel.matches(":popover-open");
  const headline = agent => modelLine(agent,ui,state.lists) || (ready(agent) ? "Auto" : statusWord(agent.status,agent));
  const cache = new Map();
  const lines = id => (cache.get(id) || state.agents.get(id)?.plan)?.lines || [];
  const fetched = new Set();
  const failures = new Set();
  let seat = 0, disposed = false, timer, request = 0;
  const buttons = crew.slice(0,n).map((_,i) => el("button",{
    type:"button",class:"pm-trigger","data-index":i,"aria-haspopup":"dialog","aria-expanded":"false",
    "aria-controls":panel.id,popovertarget:panel.id,
    onclick:event => {
      event.preventDefault();
      if (open() && i === seat) return close();
      seat = i;
      panel.setAttribute("aria-label",names[i] + " · Agent, model and effort");
      paintColumns("agent");
      if (!open()) panel.showPopover();
      expanded();
      place();
      (columns.querySelector('.pm-agent[aria-checked="true"]:enabled') || columns.querySelector("button:enabled"))?.focus({preventScroll:true});
      loadList(crew[seat]);
    }
  }));
  function expanded() {
    buttons.forEach((button,i) => button.setAttribute("aria-expanded", String(open() && i === seat)));
  }
  function close() {
    if (open()) panel.hidePopover();
    buttons[seat]?.focus({preventScroll:true});
  }
  function place() {
    if (!open()) return;
    const anchor = buttons[seat].getBoundingClientRect();
    const left = Math.min(anchor.left,innerWidth - panel.offsetWidth - 8);
    const above = anchor.top - panel.offsetHeight - 7;
    const below = anchor.bottom + 7;
    panel.style.left = Math.max(8,left) + "px";
    panel.style.top = Math.max(8,above < 8 && below + panel.offsetHeight < innerHeight - 8 ? below : above) + "px";
  }
  function paintButtons() {
    buttons.forEach((button,i) => {
      const id = crew[i], agent = state.agents.get(id);
      if (!agent) return;
      const summary = headline(agent);
      const limits = lines(id);
      const first = limits.find(line => Number.isFinite(line.left));
      const role = n === 3 ? names[i] + " · " : "";
      button.dataset.agent = id;
      button.title = [names[i] + " · " + agent.name, summary, ...limits.map(l => l.label + " · " + remaining(l))].join("\n");
      button.replaceChildren(mark(id,!ready(agent)),
        el("span",{class:"pm-label"},
          el("span",{class:"pm-name"},role,agent.name,
            first && el("span",{class:"pm-usage",text:remaining(first)})),
          el("span",{class:"pm-summary",text:summary})),
        icon("down",12));
    });
  }
  function paintPlan() {
    plan.replaceChildren(...usageRows(el,lines(crew[seat])));
  }
  function onPlan(event) {
    // An agent update is newer than the initial /plans response.
    cache.delete(event.detail);
    fetched.add(event.detail);
    paintButtons();
    if (!open()) return;
    const row = [...columns.querySelectorAll(".pm-agent")].find(button => button.dataset.id === event.detail);
    const agent = state.agents.get(event.detail);
    if (row && agent && row.disabled === ready(agent)) {
      paintColumns();
      if (crew[seat] === event.detail) loadList(event.detail);
    } else {
      if (row && agent) row.querySelector("small").textContent = headline(agent);
      paintPlan();
      place();
    }
  }
  function chooseAgent(id) {
    const pos = crew.indexOf(id);
    if (pos < 0) return;
    [crew[seat],crew[pos]] = [id,crew[seat]];
    paintButtons();
    paintColumns("agent");
    loadList(id);
  }
  function change(kind,value) {
    const id = crew[seat], patch = {[kind]:value};
    if (kind === "model") {
      const {levels} = availableEffort(state.agents.get(id),patch,state.lists.get(id));
      if (!levels.some(l => l.id === ui.picks[id]?.effort)) patch.effort = "";
    }
    ui.picks = setPick(ui,id,patch).picks;
    paintButtons();
    paintColumns(kind);
  }
  async function loadList(id, tries = 0) {
    clearTimeout(timer);
    const token = ++request;
    if (!ready(state.agents.get(id))) return;
    try {
      const list = await api("/api/agents/" + encodeURIComponent(id) + "/models" + (tries ? "" : "?fresh=1"));
      if (disposed || token !== request) return;
      failures.delete(id);
      state.lists.set(id,list);
      if (tries < 10 && open() && list.models?.some(m => m.efforts === null)) {
        timer = setTimeout(() => loadList(id, tries + 1),500);
      }
    } catch {
      if (disposed || token !== request) return;
      failures.add(id);
    }
    paintButtons();
    if (open()) paintColumns();
  }
  const quiet = text => el("p",{class:"crew-quiet",text});
  function group(label,options) {
    return el("div",{class:"pm-group",role:"radiogroup","aria-label":label},
      el("div",{class:"crew-head",text:label}),el("div",{class:"pm-options"},options));
  }
  function option(kind,id,label,checked,details,about) {
    return el("button",{class:"crew-row pm-" + kind + (kind === "agent" ? " crew-agent" : ""),
      type:"button",role:"radio","aria-checked":String(checked),"data-id":id,title:about || label,
      onclick:() => kind === "agent" ? chooseAgent(id) : change(kind,id)},
      details || el("span",{class:"crew-name",text:label}),
      checked && el("span",{class:"crew-check"},icon("check",14)));
  }
  function paintColumns(focus) {
    const active = columns.contains(document.activeElement) ? document.activeElement : null;
    const oldFind = columns.querySelector(".crew-find");
    const query = focus === "agent" ? "" : oldFind?.value || "";
    const id = crew[seat], agent = state.agents.get(id), list = state.lists.get(id);
    const pick = ui.picks[id] || {};
    const agents = [...state.agents.values()].filter(a => crew.includes(a.id)).map(a => {
      const key = a.id;
      const row = option("agent",key,a.name,key === id,[
        mark(key,!ready(a)),el("span",{class:"crew-who"},el("b",{class:"crew-name",text:a.name}),
          el("small",{text:headline(a)}))]);
      if (!ready(a)) {
        row.classList.add("is-off");
        row.disabled = true;
      }
      return row;
    });
    agents.push(el("button",{class:"crew-row pm-configure",type:"button",text:"Configure agents",
      onclick:() => {close();ctx.configureAgents();}}));
    const models = [], efforts = [];
    if (ready(agent)) {
      const current = pick.model || agent.model || "auto";
      const all = list?.models || [];
      if (all.length > 8) {
        const find = el("input",{class:"crew-find",type:"search",placeholder:"Find a model",
          "aria-label":"Find a model",autocomplete:"off",oninput:() => paintColumns()});
        find.value = query;
        models.push(find);
      }
      models.push(option("model","auto","Auto",current === "auto"));
      for (const m of all) {
        if (all.length > 8 && ![m.id,m.name,m.about].join(" ").toLowerCase().includes(query.trim().toLowerCase())) continue;
        models.push(option("model",m.id,m.name || m.id,current === m.id,null,m.about));
      }
      if (failures.has(id)) models.push(quiet("Couldn’t refresh models. Reopen to retry."));
      else if (!list || list.error) models.push(quiet(list?.error || "Loading models…"));
      const offer = availableEffort(agent,pick,list);
      for (const l of offer.levels) efforts.push(option("effort",l.id,levelName(l),offer.current === l.id,null,l.about));
      if (!efforts.length) efforts.push(quiet("Set by " + agent.name));
    } else {
      models.push(quiet(statusWord(agent.status,agent)));
    }
    const scroll = [...columns.querySelectorAll(".pm-options")].map(node => node.scrollTop);
    columns.replaceChildren(group("Agent",agents),group("Model",models),group("Effort",efforts));
    paintPlan();
    if (open()) place();
    columns.querySelectorAll(".pm-options").forEach((node,i) => {node.scrollTop = i && focus === "agent" ? 0 : scroll[i] || 0;});
    if (focus) columns.querySelector('.pm-' + focus + '[aria-checked="true"]')?.focus({preventScroll:true});
    else if (active && active === oldFind) {
      const input = columns.querySelector(".crew-find");
      input?.focus({preventScroll:true});
      input?.setSelectionRange(active.selectionStart,active.selectionEnd);
    } else if (active) {
      [...columns.querySelectorAll("button")].find(b => b.className === active.className && b.dataset.id === active.dataset.id)?.focus({preventScroll:true});
    }
  }
  panel.addEventListener("keydown",e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (!/^Arrow(Up|Down|Left|Right)$/.test(e.key) || e.target.matches("input")) return;
    const group = e.target.closest(".pm-group");
    if (!group) return;
    e.preventDefault();
    const step = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const rows = [...group.querySelectorAll("button:enabled")];
      rows[(rows.indexOf(e.target) + step + rows.length) % rows.length]?.focus();
    } else {
      const next = step === 1 ? group.nextElementSibling : group.previousElementSibling;
      (next?.querySelector('[aria-checked="true"]:enabled') || next?.querySelector("button:enabled"))?.focus();
    }
  });
  panel.addEventListener("toggle",() => {
    if (!open()) clearTimeout(timer);
    expanded();
  });
  window.addEventListener("resize",place);
  window.addEventListener("abracadabra-agent-plan",onPlan);
  paintButtons();
  api("/api/plans").then(({plans}) => {
    if (disposed) return;
    for (const [id,plan] of Object.entries(plans || {})) if (!fetched.has(id) && plan) cache.set(id,plan);
    paintButtons();
    if (open()) {paintPlan();place();}
  }).catch(() => {}); // Keep the last reported limits until a provider reports again.
  return {
    triggers:[...buttons,panel],
    dispose() {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("resize",place);
      window.removeEventListener("abracadabra-agent-plan",onPlan);
      if (open()) panel.hidePopover();
    }
  };
}
