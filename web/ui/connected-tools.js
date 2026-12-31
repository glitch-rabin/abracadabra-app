import {desktopGroups,sections,studioProviderIds} from "./connection-groups.js";
import {providerPicker,nativeStatus} from "./studio-routing.js";
import {googleConnect} from "./google-connect.js";
import {openAppControl} from "./app-control.js";
import {customTarget} from "./mcp-setup.js";
import { columns, catalog, sampleInstalled, sampleConnected } from "./tool-catalog.js";

// Keep all example connections separate from the server-backed connectors in app.js.
// The sandbox stores only demo names, options and IDs for the life of this tab.
const previewKey = "abracadabra.sandbox.tools.v1";
function loadPreview() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(previewKey));
    if (saved?.access && saved.defaults && Array.isArray(saved.custom) && Array.isArray(saved.installed)) return saved;
  } catch {}
  return {
    access: Object.fromEntries(sampleConnected.map(id => [id, "ask"])),
    defaults: { Design: "figma", Presentations: "slides" },
    installed: [...sampleInstalled],
    custom: [],
  };
}
// Used only by the simulated workbench. Never authorizes a live action.
let currentPreview;
export function previewAccess(id) {
  if (!currentPreview && !globalThis.document?.querySelector('meta[name="abracadabra-simulated"]')) return null; // see web/app.js
  currentPreview ??= loadPreview();
  return currentPreview.access[id] || null;
}
const filters = ["All tools", "Studio providers", "Connected", "Installed", "Not connected"];

export function createConnectedTools({ el, icon, discovery, rescan, live: desktop = false, classic = true, openLive,
  api, project, projects, changeProject, initialTool, onUpdate, openGrowth, openAgent, routing }) {
  const preview = currentPreview = desktop ? null : loadPreview();
  const path = desktop && project?.id && "/api/integrations/" + encodeURIComponent(project.id);
  let providers = [], apps = [], pending = false, readVersion=0, loaded=false;
  let area=initialTool==="studio-providers"||initialTool==="studio-custom"?"Studio":initialTool==="app-control"?"This Mac":
    ["growth-sources","search-console","analytics","promptwatch","profound","searchable","meta-ads","plausible","posthog","hubspot"].includes(initialTool)?"Growth":"All";
  let routeView=routing?.get(project);
  const control={id:"app-control",name:"Assign an app",symbol:"monitor",target:"control",hint:"Control one running app",keywords:"mac desktop computer use window focus zoom find commands menu buttons shortcuts blender capcut premiere photoshop unity",group:"App control"};
  function assignment(id) {
    control.name=id?"Manage assigned app":"Assign an app";
    control.hint=id||"Control one running app";
    control.connected=Boolean(id);
  }
  const appPanel=preferredApp=>openAppControl({preferredApp,el,icon,api,project,detail,modal,onUpdate,
    onRead:id=>{assignment(id);update();}});
  function routeError(err){
    feedback.hidden=false;
    feedback.replaceChildren(small(err.message||"Couldn’t select a Studio provider."),button("Retry","ct-btn",readProviders));
  }
  async function chooseProvider(id){
    try{
      routeView=await routing.select(project,id);
      feedback.hidden=true;
      update();
      live.textContent="Studio provider updated";
      if(modal.open)modal.close();
    }catch(e){routeError(e)}
  }
  function setupTool(id){
    if(id==="app-control")return appPanel();
    const provider=providers.find(p=>p.id===id);
    const alternate=providers.find(p=>p.id==="agent-"+id);
    if(id==="promptwatch" && provider?.connected)return openProvider(provider);
    if(provider && alternate && (id==="promptwatch" || provider.kind==="mac"))return methods({...provider,alternate});
    if(provider)return openProvider(provider);
  }
  function bindCustom(category) {
    const route=providers.find(p=>p.id==="custom");
    if(!route)return;
    openRoute({...route,name:"Add custom · "+category,addTo:category,saved:false,connected:false,
      help:"Choose an agent connector for this project, or add a new MCP server and rescan. Binding saves the route only."},true);
  }
  function setupCustom(){
    const custom=providers.find(p=>p.id==="custom");
    if(custom) customSetup(custom,()=>openRoute(custom));
  }
  const isReady = tool => Boolean(preview.access[tool.id]);
  const methodOf = tool => preview.methods?.[tool.id] || tool.route;
  const isInstalled = tool => preview.installed.includes(tool.id);
  const needsInstall = tool => tool.route === "Mac app" && !isInstalled(tool);
  const withCustom = group => ({
    ...group,
    tools: group.tools.concat(preview.custom.filter(tool => (tool.category || "Custom") === group.title)),
  });
  const button = (label, style, onclick, ...content) =>
    el("button", { type: "button", class: style, onclick, "aria-label": label }, content.length ? content : label);
  const small = text => el("p", { class: "ct-note", text });
  const option = (value, text) => el("option", { value, text });
  const seat = el("div", { class: "ct-catalog" });
  const live = el("div", { class: "ct-sr", role: "status", "aria-live": "polite" });
  const modal = el("dialog", { class: "ct-detail", "aria-labelledby": "ct-title" });
  const mac = el("div", { hidden: true }, discovery);
  const root = el("div", { class: "ct-hub" });
  const search = el("input", {
    type: "search", placeholder: "Search tools", "aria-label": "Search tools by name or task",
    autocomplete: "off", spellcheck: "false", oninput: () => update(true),
  });
  const filter = el("select", { "aria-label": "Filter tools", onchange: () => update(true) },
    (desktop ? ["All tools", "Connected", "Needs attention", "Not connected", "Studio providers", "Direct integrations", "Agent connectors", "Mac apps"] : filters)
      .map(text => option(text, text)));
  if (new URLSearchParams(location.search).get("filter") === "providers") filter.value = "Studio providers";
  const filterLabel = el("label", { class: "ct-filter" }, icon("sliders", 16), filter);
  const heading = el("div", { class: "ct-heading" },
    el("h2", { text: "Connected tools" }),
    !desktop && el("span", { class: "ct-preview", text: "Preview", title: "Sample connections for this sandbox tab" }));
  const find = el("div", { class: "ct-find" }, icon("search", 17), search, filterLabel);
  const scan = button("Connectors on this Mac", "ct-btn ct-device", showMac, icon("monitor", 17), el("span", { text: desktop?"Agent sharing":"On this Mac" }));
  scan.title = "Connectors on this Mac";
  const header = el("div", { class: "ct-header" }, heading, scan, find);
  const scope = el("div", {class:"ct-project"}, icon("folder", 14), el("span", {text:project?.name || "No project"}));
  if(desktop && changeProject && projects?.length>1){
    const picker=el("select",{"aria-label":"Project for connections",onchange:event=>changeProject(event.target.value)},
      projects.map(p=>option(p.id,p.name)));
    picker.value=project?.id || "";
    scope.append(icon("down",12),picker);
    scope.title="Switch the project shown in Connections";
  }
  const summary = small("");
  function quickFilter(value,style){
    const item=button(value,style,()=>{
      area="All";
      search.value="";
      filter.value=filter.value===value?"All tools":value;
      update(true);
    });
    item.hidden=true;
    return item;
  }
  const configured=quickFilter("Connected","ct-quick");
  const issues=quickFilter("Needs attention","ct-quick ct-warning");
  const reload=button("Reload connection status","ct-reload",async()=>{if(await readProviders())onUpdate?.();},icon("again",14));
  reload.title="Reload saved connections on this Mac";
  reload.hidden=!path;
  const feedback = el("div", {class:"ct-feedback", role:"status", hidden:true});
  root.append(header);
  const sectionsBar=el("nav",{class:"ct-areas","aria-label":"Tool categories"});
  function paintAreas(){
    if(!desktop)return;
    sectionsBar.replaceChildren(...sections.map(label=>{
      const item=button(label,"ct-area",()=>{
        area=label;
        search.value="";
        filter.selectedIndex=0;
        update(true);
        sectionsBar.querySelector?.('[aria-pressed="true"]')?.focus({preventScroll:true});
      });
      item.setAttribute("aria-pressed",String(label===area));
      return item;
    }));
  }
  if (desktop) root.append(el("div", { class:"ct-scope" }, scope,
    el("div",{class:"ct-totals"},summary,configured,issues,reload)),sectionsBar,feedback);
  root.append(live, seat, mac, modal);
  root.addEventListener("keydown", event => {
    if (!modal.open && event.key === "Escape" && (search.value || filter.selectedIndex)) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }
  });

  function logo(tool) {
    const mark = tool.asset
      ? el("img", { src: "/icons/tools/" + tool.asset, alt: "", draggable: "false" })
      : icon(tool.symbol || (tool.id === "computer" ? "monitor" : "plug"), 19);
    return el("span", { class: "ct-logo", "data-brand": tool.asset ? tool.id : "system" }, mark);
  }

  const connected=tool=>Boolean(tool.connected || tool.alternate?.connected);
  const attention=tool=>Boolean(tool.problem || tool.alternate?.problem);
  function groupsFor(section){
    const groups=desktopGroups(providers,apps,section,path ? control : null,classic);
    for(const group of groups.flat()) group.tools=group.tools.map(tool=>{
      const native=tool.target==="studio" && nativeStatus(tool,routeView);
      if(native)return {...tool,...native};
      if(tool.app?.enabled && !tool.app.installed)return {...tool,problem:"App unavailable. Reinstall or disconnect."};
      return tool;
    });
    return groups;
  }
  function updateTotals(groups){
    if(!loaded)return;
    const tools=groups.flat().flatMap(group=>group.tools);
    const count=tools.filter(connected).length, errors=tools.filter(attention).length;
    for(const [item,value,n,label] of [[configured,"Connected",count,"connected"],[issues,"Needs attention",errors,errors===1?"needs attention":"need attention"]]){
      item.hidden=!n && filter.value!==value;
      item.textContent=n+" "+label;
      item.setAttribute("aria-pressed",String(filter.value===value));
      item.title=filter.value===value ? "Show all tools" : item===issues ? "Show tools needing attention" : "Show connected tools";
    }
    summary.hidden=count>0 || errors>0;
    summary.textContent=summary.hidden?"":"Connect a tool to this project";
  }
  function readStatus(tool) {
    if (!tool.connected || !tool.reportSpec) return "";
    if (!tool.report?.metrics) return tool.problem?"First report failed":"No report yet";
    if (tool.problem) return "Saved report · Refresh failed";
    const stamp=new Date(tool.syncedAt);
    if (!tool.syncedAt || !Number.isFinite(stamp.getTime())) return "Report ready";
    const options=stamp.toDateString()===new Date().toDateString()
      ? {hour:"numeric",minute:"2-digit"} : {month:"short",day:"numeric"};
    return "Report ready · "+stamp.toLocaleString(undefined,options);
  }

  function row(tool, group) {
    if (desktop && tool.alternate) {
      const second=tool.alternate;
      const any=tool.connected||second.connected;
      const issue=tool.problem||second.problem;
      const label=readStatus(tool) || (tool.kind==="mac" ? (second.connected ? "Agent · "+second.label : "Blender MCP detected") :
        tool.connected&&second.connected?"Account and agent":tool.connected?(studioProviderIds.includes(tool.id)?"Account only · Set up generation":"Account connected"):second.connected?"Agent · "+second.label:
        tool.id==="promptwatch"?"API key or agent":studioProviderIds.includes(tool.id)?"Generate via agent · Account data":"Account or agent");
      const identity=tool.connected && !tool.kind && tool.label;
      const hint=[identity,label,second.connected && tool.connected && second.label,second.problem && "Check agent"].filter(Boolean).join(" · ");
      const main=button((any?"Manage ":"Connect ")+tool.name,"ct-row ct-provider",()=>methods(tool),
        logo(tool),el("span",{class:"ct-name"},el("span",{text:tool.name}),el("small",{text:hint,title:hint})),
        el("span",{class:issue?"ct-btn ct-warning":any?"ct-ready":"ct-btn",text:issue?"Review":any?"Manage":"Set up"}));
      main.dataset.id=tool.id;
      return main;
    }
    if (desktop && (!tool.target || tool.app)) {
      const missing = tool.app ? !tool.app.installed : tool.kind==="mac" && !tool.installed;
      const hint = readStatus(tool) || (missing ? "Not installed" : tool.app ? "JPEG and PNG" : tool.problem ? "Needs attention" :
        tool.connected ? (tool.kind==="mac" ? "Launch shortcut" : tool.label) : tool.kind==="agent" ? "Via agent" : tool.kind==="mac" ? "Installed · Launch shortcut" : tool.oauth ? (tool.oauth.configured?"Sign in with Google":"Google setup required") : "");
      const description=tool.connected && tool.label && (tool.reportSpec || tool.problem) ? tool.label+" · "+hint : hint;
      const status = tool.problem ? "Review" : missing ? "Details" :
        tool.kind==="agent" ? (tool.connected ? "Bound" : tool.options?.length ? "Bind" : tool.through?.length ? "Connect" : tool.setup ? "Set up" : tool.custom ? "Add MCP" : "Needs MCP") :
        tool.kind==="mac" ? (tool.connected ? "Manage" : "Set up") : tool.connected ? "Connected" : "Connect";
      const result = button((tool.connected || missing ? "Manage " : "Connect ") + tool.name, "ct-row ct-provider",
        () => tool.app ? openApp(tool) : openProvider(tool), logo(tool),
        el("span", {class:"ct-name"}, el("span", {text:tool.name}), description && el("small",{text:description,title:description})),
        el("span", {class:tool.problem ? "ct-btn ct-warning" : tool.connected ? "ct-ready" : "ct-btn", text:status}));
      result.dataset.id = tool.id;
      result.title = tool.problem || (tool.oauth ? "Connect a Google account or service account" : tool.help || tool.hint || tool.name);
      return result;
    }
    if (desktop) {
      const result = button("Open " + tool.name, "ct-row ct-native",
        () => tool.id==="app-control" ? appPanel() : openLive(tool.target, tool.destination || tool.id), logo(tool),
        el("span", { class:"ct-name" }, el("span", { text:tool.name }), el("small", { text:tool.hint })),
        tool.problem ? el("span",{class:"ct-btn ct-warning",text:"Review"}) : icon("right", 15));
      result.dataset.id = tool.id;
      return result;
    }
    const connected = isReady(tool);
    const status = connected ? "Connected" : needsInstall(tool) ? "Download" : "Connect";
    const hint = isInstalled(tool) ? "Installed"
      : tool.custom || (connected && tool.routes) ? methodOf(tool) : null;
    const label = connected ? "Manage " + tool.name : status + " " + tool.name;
    const result = button(label, "ct-row", () => showTool(tool, group),
      logo(tool),
      el("span", { class: "ct-name" }, el("span", { text: tool.name }), hint && el("small", { text: hint })),
      el("span", { class: connected ? "ct-ready" : "ct-btn", text: status }));
    result.dataset.id = tool.id;
    result.title = tool.read;
    return result;
  }

  function methods(tool) {
    const alternate=tool.alternate;
    const creative=routeView?.options.some(p=>p.tool===alternate.id);
    const line=(provider,label,hint)=>button(label,"ct-method",()=>openProvider(provider),
      el("span",{class:"ct-name"},el("strong",{text:label}),el("small",{text:hint})),icon("right",14));
    if(tool.kind==="mac")return detail(logo(tool),tool.name,project.name,
      line(alternate,"Work with a scene",alternate.problem || (alternate.connected ? "Bound to "+alternate.label : "Choose a Blender MCP connector")),
      line(tool,"Open or control Blender",tool.installed?"Find app commands or manage its window":"Check installation on this Mac"),footer(cancel()));
    const account=line(tool,tool.id==="promptwatch"?(tool.connected?"Manage API key":"Connect API key"):"Account data",tool.connected ? [tool.label,readStatus(tool) || (tool.problem && "Check access")].filter(Boolean).join(" · ") :
      tool.id==="promptwatch"?"Read-only access · Build reports in Growth":tool.oauth ? "Google sign-in or service account" : tool.id==="fal"?"Usage and billing only":
      tool.id==="runway"?"API credits and usage only":tool.id==="topaz"?"Credit balance only":tool.id==="elevenlabs"?"Browse voices":"Read account details with an API token");
    const agent=line(alternate,creative?"Use in Studio":"Use via agent",alternate.problem || (alternate.connected ? alternate.label :
      alternate.options?.length?"Choose an existing agent connector":alternate.through?.length?"Connect through Claude · Browser sign-in":alternate.setup?(tool.id==="promptwatch"?"Sign in through Codex · Ask about prompts and citations":"Set up in Codex"):"Connect a compatible MCP server"));
    detail(logo(tool),tool.name,project.name,...(creative?[agent,account]:[account,agent]),footer(cancel()));
  }

  function defaultPicker(group) {
    const current = group.tools.find(tool => tool.id === preview.defaults[group.title] && isReady(tool));
    const select = el("select", { "aria-label": "Default for " + group.title },
      option("", "Auto"),
      group.tools.map(tool => option(tool.id, isReady(tool) ? tool.name : "Set up " + tool.name + "…")));
    select.value = current?.id || "";
    const picker = el("label", { class: "ct-default", title: "Auto selects an available tool for each task" },
      el("span", { class: "ct-muted", text: "Default" }),
      current && logo(current), el("span", { class: "ct-choice", text: current?.name || "Auto" }),
      icon("down", 12), select);
    select.onchange = () => {
      const tool = group.tools.find(item => item.id === select.value);
      select.value = current?.id || "";
      if (tool && !isReady(tool)) return showTool(tool, group, true);
      preview.defaults[group.title] = tool?.id || "";
      commit(group.title + " default updated", select.getAttribute("aria-label"));
    };
    return picker;
  }

  function card(group, tools) {
    const custom = !desktop && group.title === "Custom";
    const studioGroup=desktop && loaded && group.title==="Studio providers" && routing && project?.id;
    const action = studioGroup && routeView && !routeView.error ? providerPicker({
      el,icon,view:routeView,choose:chooseProvider,setup:setupTool,add:setupCustom,openNative:id=>openLive("studio",id),
    }) : custom
      ? button("Add custom tool", "ct-btn", () => addCustom(), icon("plus", 14), "Add custom tool")
      : desktop || group.title === "Computer use" ? null : defaultPicker(group);
    return el("section", { class: "ct-group", "aria-label": group.title },
      el("div", { class: "ct-group-head" }, el("h3", { text: group.title }), action,
        desktop && path && providers.some(p=>p.id==="custom") &&
          button("Add custom to "+group.title,"ct-btn ct-category-add",()=>bindCustom(group.title),icon("plus",14))),
      tools.length ? tools.map(tool => row(tool, group)) : small("Add a remote or local MCP server."),
      studioGroup && routeView?.problem && el("p",{class:"ct-note ct-warning",text:routeView.problem}),
      studioGroup && button("Add custom provider","ct-add-provider",setupCustom,icon("plus",14),"Add custom provider"),
      !desktop && group.providerGroup && button("Add custom provider for " + group.title, "ct-add-provider",
        () => addCustom(group), icon("plus", 15), "Add custom provider"));
  }

  function clear() {
    search.value = "";
    filter.selectedIndex = 0;
    update(true);
    search.focus();
  }

  function update(resetScroll = false) {
    if(desktop && path && !loaded){
      paintAreas();
      seat.replaceChildren();
      return;
    }
    const active=globalThis.document?.activeElement;
    const focusedId=seat.contains?.(active) && active?.dataset.id;
    const focusedArea=sectionsBar.contains?.(active);
    const scroll=seat.scrollTop;
    paintAreas();
    const groups = desktop ? groupsFor(area) : columns;
    if(desktop)updateTotals(area==="All"?groups:groupsFor("All"));
    const query = search.value.toLowerCase().trim();
    const words = query.split(/\s+/);
    let count = 0;
    const quick=desktop && ["Connected","Needs attention"].includes(filter.value);
    filterLabel.dataset.active = String(filter.selectedIndex !== 0 && !quick);
    filterLabel.title = "Filter · " + filter.value;
    const stacks = [[], []];
    const heights = [0, 0];
    // Keep browse order stable. Search results should fill both columns,
    // even if everything matched the same side of the original catalog.
    for (let i = 0; i < Math.max(...groups.map(column => column.length)); i++) {
      for (const [side, column] of groups.entries()) {
        if (!column[i]) continue;
        const group = desktop ? column[i] : withCustom(column[i]);
        if (filter.value === "Studio providers" && !(desktop ? ["Studio providers","Image editing","Video & audio"].includes(group.title) : group.providerGroup)) continue;
        const tools = group.tools.filter(tool => {
          if (desktop) {
            if (filter.value === "Studio providers" && !studioProviderIds.includes(tool.id) &&
                !routeView?.options?.some(o=>o.tool===tool.id || o.tool===tool.alternate?.id)) return false;
            if (filter.value === "Connected" && !connected(tool)) return false;
            if (filter.value === "Needs attention" && !attention(tool)) return false;
            if (filter.value === "Not connected" && ((tool.target && !tool.app && tool.target!=="studio" && tool.id!=="app-control") || connected(tool))) return false;
            if (filter.value === "Direct integrations" && (tool.target || tool.kind)) return false;
            if (filter.value === "Agent connectors" && tool.kind!=="agent" && !tool.alternate) return false;
            if (filter.value === "Mac apps" && !tool.app && tool.kind!=="mac" && tool.id!=="app-control") return false;
            const terms = [group.area,group.title,group.title==="Search & AI visibility" && "geo seo aeo citations",tool.oauth && "Google OAuth sign-in",tool.group,tool.alternate?.name,tool.alternate?.label,tool.alternate && "mcp agent",tool.name,tool.hint,tool.keywords,tool.target,tool.help,tool.label,tool.id,
              tool.kind==="agent"?"mcp agent":tool.kind].join(" ").toLowerCase();
            return words.every(word => terms.includes(word));
          }
          if (filter.value === "Connected" && !isReady(tool)) return false;
          if (filter.value === "Not connected" && isReady(tool)) return false;
          if (filter.value === "Installed" && !isInstalled(tool)) return false;
          const terms = [tool.name, group.title, tool.route, tool.routes?.join(" "), tool.read, tool.action, tool.setup,
            tool.route === "Mac app" ? "desktop" : "", isInstalled(tool) ? "installed" : "",
            isReady(tool) ? "connected" : "", tool.custom ? "mcp" : ""].join(" ").toLowerCase();
          return words.every(word => terms.includes(word));
        });
        count += tools.length;
        if (tools.length || (!desktop && group.title === "Custom" && !filter.selectedIndex && (!query || /^(custom|mcp|local mcp|remote mcp)$/.test(query)))) {
          const target = query || filter.selectedIndex ? Number(heights[0] > heights[1]) : side;
          const section = card(group, tools);
          section.style.order = String(i * 2 + side);
          stacks[target].push(section);
          heights[target] += tools.length + 1.5;
        }
      }
    }
    const rendered = stacks.filter(stack => stack.length).map(stack => el("div", { class: "ct-column" }, stack));
    const line = filter.selectedIndex && !quick ? el("div", { class: "ct-applied" },
      button("Clear filter", "ct-btn", () => { filter.selectedIndex = 0; update(true); filter.focus(); },
        filter.value + " · " + count, icon("x", 13))) : null;
    const grid = rendered.length ? el("div", { class: "ct-grid" }, rendered)
      : el("div", { class: "ct-empty" }, icon("search", 26), el("h3", { text: "No matching tools" }),
          small("Try another name, category or task."), button("Clear search", "ct-btn", clear),
          !desktop && button("Add custom tool", "ct-link", () => addCustom()));
    seat.replaceChildren(...[line, grid].filter(Boolean));
    live.textContent = count + (count === 1 ? " tool" : " tools");
    seat.scrollTop=resetScroll ? 0 : scroll;
    if(focusedId)([...seat.querySelectorAll(".ct-row")].find(r=>r.dataset.id===focusedId) || search).focus({preventScroll:true});
    if(focusedArea)sectionsBar.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  }

  function commit(message, focusLabel) {
    const oldScroll = seat.scrollTop;
    if (modal.open) modal.close();
    try { sessionStorage.setItem(previewKey, JSON.stringify(preview)); } catch {}
    window.dispatchEvent(new Event("abracadabra-preview-tools"));
    update();
    seat.scrollTop = oldScroll;
    const next = [...seat.querySelectorAll("[aria-label]")].find(item => item.getAttribute("aria-label") === focusLabel);
    (next || search).focus({ preventScroll: true });
    live.textContent = message;
  }

  // Nested native dialogs trap focus and return it to the triggering row on cancel.
  function detail(mark, title, subtitle, ...body) {
    const close = button("Close details", "ct-close", () => !pending && modal.close(), icon("x", 17));
    modal.replaceChildren(el("div", { class: "ct-dialog-body" }, close,
      el("div", { class: "ct-identity" }, mark, el("div", {},
        el("h3", { id: "ct-title", text: title }), small(subtitle))), body));
    if (!modal.open) modal.showModal();
    else close.focus();
    modal.scrollTop = 0;
  }
  modal.onclick = event => {
    if (event.target === modal && !pending) modal.close();
  };
  modal.oncancel = event => { if (pending) event.preventDefault(); };
  modal.onclose = () => {
    if (!modal.open) {
      mac.hidden = true;
      root.insertBefore(mac, modal);
      modal.replaceChildren();
    }
  };
  const primary = (text, onclick) => button(text, "ct-btn ct-primary", onclick);
  const footer = (...actions) => el("div", { class: "ct-actions" }, actions);
  const cancel = () => button("Cancel", "ct-btn", () => modal.close());

  function showMac() {
    mac.hidden = false;
    const refresh = button("Scan again", "ct-btn", async () => {
      refresh.disabled = true;
      refresh.textContent = "Scanning…";
      await rescan();
      if (path) await readProviders();
      refresh.disabled = false;
      refresh.replaceChildren(icon("again", 14), "Scan again");
    }, icon("again", 14), "Scan again");
    detail(logo({ id: "computer" }), "Connectors on this Mac", "Agent settings",
      small(desktop ? "Changes to sharing apply to new chats." :
        "This scan checks the isolated sandbox. Only connectors you switch on are shared with new chats."),
      mac, footer(refresh, primary("Done", () => modal.close())));
  }

  async function readProviders() {
    if (!path) {
      summary.textContent = "Choose a project to connect a data source.";
      return false;
    }
    const version=++readVersion;
    const stale=()=>version!==readVersion || root.isConnected===false;
    reload.disabled=true;
    seat.setAttribute("aria-busy","true");
    if(!loaded)summary.textContent = "Checking connections…";
    feedback.hidden = true;
    try {
      const data = await api(path);
      if(stale())return false;
      if(!Array.isArray(data?.providers) || (data.routes && !Array.isArray(data.routes)) ||
        (data.macApps && !Array.isArray(data.macApps)))throw new Error("Couldn’t read saved connections. Try again.");
      if(routing)void routing.read(project).then(view=>{
        if(stale())return;
        routeView=view;
        update();
      }).catch(error=>{
        if(stale())return;
        routeView=routing.get(project);
        update();
        routeError(error);
      });
      providers = [...data.providers, ...(data.routes || [])].map(tool=>tool.id==="computer"?{...tool,name:"Computer-use connector",keywords:"Use this Mac desktop control"}:tool);
      apps = data.macApps || [];
      assignment(data.assignedApp);
      loaded=true;
      update();
      const first=initialTool;
      initialTool="";
      if(first && !modal.open && root.isConnected!==false) {
        if(first==="studio-custom")setupCustom();
        else setupTool(first);
      }
      return true;
    } catch (err) {
      if(stale())return false;
      if(!loaded)summary.textContent = "Connection status unavailable";
      feedback.hidden = false;
      feedback.replaceChildren(small(err?.message || "Couldn’t load project connections."),button("Retry","ct-btn",readProviders));
      if(loaded)feedback.prepend?.(small("Showing last known status."));
      return false;
    } finally {
      if(!stale()){
        reload.disabled=false;
        seat.setAttribute("aria-busy","false");
      }
    }
  }

  const alert = () => el("p",{class:"ct-error",role:"alert",hidden:true});
  function message(node,text){
    node.hidden=false;
    node.textContent=text;
    node.scrollIntoView?.({block:"nearest"});
  }
  let locked=[];
  function busy(value) {
    pending = value;
    modal.setAttribute("aria-busy",String(value));
    if(value)locked=[...modal.querySelectorAll("button,input,select,textarea")].filter(control=>!control.disabled);
    for(const control of locked)control.disabled=value;
    if(!value)locked=[];
  }

  // The server confirms connection and report state independently.
  async function save(tool, action, error, values) {
    if (pending) return;
    let savedId=tool.id;
    busy(true);
    message(error,action === "disconnect" ? "Disconnecting…" : action === "refresh" ? "Refreshing…" :
      action === "open" ? "Opening…" : action==="connect-claude" ? "Finish signing in through Claude in your browser…" : action==="agent-access" ? "Saving…" :
      ["setup","login","register"].includes(action) ? "Opening Terminal…" :
      action==="promptwatch-connect" ? (tool.report?.metrics ? "Checking the current report with this key…" : "Saving the key on this Mac…") :
      tool.kind==="agent" ? "Saving agent selection…" : tool.kind==="mac" ? "Saving shortcut…" : "Checking access…");
    try {
      if (tool.app) {
        await api("/api/projects/"+encodeURIComponent(project.id)+"/studio-apps", {app:tool.app.id, enabled:action==="connect"});
      } else {
        const guard=tool.kind ? ("bindingId" in tool ? {bindingId:tool.bindingId} : {})
          : {bindingId:tool.bindingId ?? (tool.connected?"legacy":null)};
        const result=await api(path,{id:tool.id,action,...guard,...(values ? {values} : {})});
        if(result?.route) savedId=result.route;
      }
    } catch (err) {
      if(action==="agent-access" || action==="connect-claude"){
        // A lost HTTP response does not tell us whether the account changed.
        // Read once and show the saved state. Never toggle or register twice.
        const loaded=await readProviders();
        busy(false);
        if(!modal.open || root.isConnected===false || error.isConnected===false)return;
        const fresh=loaded && providers.find(p=>p.id===tool.id);
        const same=fresh?.connected && fresh.bindingId===tool.bindingId;
        const notice=action==="connect-claude" ? err.message || "Claude sign-in didn’t finish." :
          same ? (fresh.agents ? "Agent access is still on." : "Agent access is off.") :
          "Agent access could not be confirmed. Check the account again.";
        detail(logo(tool),tool.name,project.name,
          el("p",{role:"alert",class:"ct-warning",text:notice}),
          action==="agent-access" && small(err.message || "The change couldn’t be confirmed."),
          footer(cancel(),fresh ? primary("Review connection",()=>openProvider(fresh)) :
            primary("Check again",()=>rescanRoute(tool,false))));
        return;
      }
      busy(false);
      if(action==="promptwatch-connect" && err.status===409 && /expired/i.test(err.message))return "expired";
      message(error,err.message || "Couldn’t update this connection. Try again.");
      const changed=err.status===409 && /connection changed/i.test(err.message);
      if (action==="refresh" || changed) {
        const ok=await readProviders();
        onUpdate?.();
        const fresh=providers.find(p=>p.id===tool.id);
        if(!ok || error.isConnected===false || !modal.open || root.isConnected===false)return;
        if(changed && fresh)return detail(logo(tool),tool.name,project.name,small(err.message),
          footer(cancel(),primary("Review connection",()=>openProvider(fresh))));
        if(fresh?.connected && fresh.problem &&
            (fresh.reportSpec || fresh.projectPicker))openProvider(fresh);
      }
      return;
    }
    if (action==="login" || action==="connect-claude") {
      busy(false);
      if (modal.open && root.isConnected!==false) detail(logo(tool),tool.name,project.name,
        small(action==="connect-claude" ? "Claude finished sign-in. Rescan and choose the connector to use it in this project." :
          "Finish sign-in in your browser, then return here to choose the connector for this project."),
        footer(cancel(),primary("Rescan",()=>rescanRoute(tool,true))));
      return;
    }
    if (action==="setup" || action==="register") {
      busy(false);
      if (modal.open && root.isConnected!==false) finishSetup(tool);
      return;
    }
    if (action === "open") {
      busy(false);
      modal.close();
      return;
    }
    message(error,"Confirming the saved connection…");
    const loaded = await readProviders();
    busy(false);
    onUpdate?.();
    if (!modal.open || root.isConnected===false) return;
    if (!loaded) {
      detail(logo(tool),tool.name,project.name,small("The request finished, but the connection status couldn’t be loaded. Check again before resubmitting."),
        footer(cancel(),primary("Check again",()=>rescanRoute(tool,false))));
      return;
    }
    if (action==="disconnect") {
      modal.close();
      feedback.hidden=false;
      feedback.replaceChildren(small(tool.name+" disconnected from "+project.name),
        button("Dismiss","ct-reload",()=>{feedback.hidden=true;},icon("x",14)));
      return;
    }
    if (tool.app) {
      const app = apps.find(a=>a.id===tool.app.id);
      if (app) return openApp({...tool,app});
    } else {
      const fresh = providers.find(p=>p.id===savedId);
      if (fresh?.connected) return openProvider(fresh);
    }
    detail(logo(tool),tool.name,project.name,small("This project has no active connection yet. Check the setup and try again."),
      footer(cancel(),primary("Review setup",()=>rescanRoute(tool,false))));
  }

  // Keys for every agent: this one account, in this project, open to agents or not. Reading only.
  // The server keeps the switch with the account, so a new account always starts closed.
  function agentAccess(tool, error) {
    const box = el("input", { type: "checkbox", name: "agents", checked: tool.agents === true, "aria-describedby": "ct-agents-note" });
    box.onchange = () => {
      const on = box.checked;
      box.checked = tool.agents === true;
      return save(tool, "agent-access", error, {on});
    };
    const extra = {hubspot:"contact records",attio:"people and company records",notion:"shared pages",
      analytics:"analytics reports","search-console":"search performance",posthog:"saved insights",
      plausible:"site statistics",promptwatch:"visibility scores"}[tool.id];
    const scope = extra ? "reports and "+extra : "reports";
    return el("label", { class: "ct-agents" }, box,
      el("span", {}, el("strong", { text: "Agents can read through this account" }),
        el("small", { id: "ct-agents-note", text: "All agents in this project can read "+scope+" from "+tool.name+". Results can enter chat. Your key stays on this Mac." })));
  }

  function confirmRemoval(tool, back) {
    const error = alert();
    detail(logo(tool), "Disconnect "+tool.name+"?", project.name,
      small(tool.app ? "Stop exchanging files with this app for this project." :
        tool.kind ? "Remove the link from this project. The app and your agent settings will stay in place." :
        tool.authMethod==="oauth" ? "Remove this project’s saved Google access and stop syncing. To revoke access across all projects, visit your Google Account." :
        "Remove this project’s saved connection and stop syncing its data."),
      tool.authMethod==="oauth" && el("a",{href:"https://myaccount.google.com/connections",target:"_blank",rel:"noopener noreferrer",class:"ct-link ct-docs",text:"Google Account connections ↗"}),
      error, footer(button("Cancel","ct-btn",back),
        button("Disconnect","ct-btn ct-remove",()=>save(tool,"disconnect",error))));
  }

  function openApp(tool) {
    const {app} = tool;
    const error = alert();
    detail(logo(tool), tool.name, project.name,
      small(!classic ? "Exchanging files with this app is not part of this copy of abracadabra. You can disconnect it." :
        app.installed ? "Exchange a JPEG or PNG working copy in Classic Studio. The original stays in your library." :
        "Install " + tool.name + " on this Mac, then check again."),
      error, footer(
        app.installed && button("Control on this Mac","ct-btn",()=>appPanel(tool)),
        app.enabled && button("Disconnect","ct-link ct-danger",()=>confirmRemoval(tool,()=>openApp(tool))),
        !classic ? null :
        !app.installed ? button("Check again","ct-btn",async()=>{modal.close();await readProviders();}) :
        app.enabled ? primary("Open file exchange",()=>{modal.close();openLive("classic",app.id);}) :
          primary("Connect",()=>save(tool,"connect",error))));
  }

  async function rescanRoute(tool, edit) {
    busy(true);
    const loaded = await readProviders();
    busy(false);
    const fresh = providers.find(p=>p.id===tool.id);
    if (loaded && fresh) {
      if(tool.addTo)return bindCustom(tool.addTo);
      if(tool.kind==="mac" && providers.some(p=>p.id==="agent-"+tool.id))return setupTool(tool.id);
      openProvider(fresh,edit);
    } else if (modal.open) detail(logo(tool),tool.name,project.name,
      small(loaded?"This connector is no longer available. Check the agent setup, then rescan.":"Unable to check connections. Try again."),
      footer(cancel(),primary("Rescan",()=>rescanRoute(tool,edit))));
  }

  function customSetup(tool,back) {
    const error=alert();
    const named=tool.id!=="custom";
    const name=el("input",{class:"ct-input",name:"name",autocomplete:"off",spellcheck:"false",
      autocapitalize:"off",placeholder:"my-research", "aria-label":"Server name"});
    const url=el("input",{class:"ct-input",name:"url",type:"url",autocomplete:"off",spellcheck:"false",
      autocapitalize:"off",placeholder:"https://tools.example.com/mcp","aria-label":"Server URL"});
    const review=()=>{
      const values={url:url.value.trim(),...(!named?{name:name.value.trim()}: {})};
      let setup;
      try { setup=customTarget(tool.custom,values); }
      catch(e){error.hidden=false;error.textContent=e.message;return}
      confirmSetup({...tool,setup},draw,values);
    };
    const draw=()=>{
      detail(logo(tool),named?"Add an MCP server for "+tool.name:"Add a custom MCP server",project.name,
        small("Use a public HTTPS endpoint you trust. The address stays in local setup files. Keep keys and private links out of this form."),
        !named && el("label",{class:"ct-field"},"Server name",name),
        el("label",{class:"ct-field"},"Server URL",url),
        small("For local programs and services that need secret headers, configure them in your agent and rescan."),
        error,footer(button("Back","ct-btn",back),primary("Review server",review)));
      (named?url:name).focus();
    };
    draw();
  }

  function confirmSetup(tool, back, customValues) {
    const error = alert();
    detail(logo(tool),"Add "+tool.name+" to Codex?","All Codex projects on this Mac",
      el("div",{class:"ct-spec"},el("strong",{text:tool.setup.name+" · MCP server"}),
        el("code",{text:tool.setup.url})),
      small("Terminal will add this server to your Codex settings, including outside this project. Other agents won’t be given access."),
      small(customValues ? "You supplied this address. Confirm it again in Terminal by typing ADD. Check the permissions before approving access." :
        "Sign in through your browser and review the permissions before approving access."),
      error,footer(button("Cancel","ct-btn",back),primary("Add to Codex",()=>save(tool,customValues?"register":"setup",error,customValues))));
  }

  // Terminal starts the login flow asynchronously. Only a rescan can
  // establish that Codex actually has a connector the user can bind.
  function finishSetup(tool) {
    detail(logo(tool),"Finish "+tool.name+" setup","Codex · "+project.name,
      small((tool.setup.custom?"Check the address in Terminal and type ADD to continue. ":"")+"Follow the sign-in prompts. For OAuth servers you can also start sign-in separately in Terminal."),
      el("div",{class:"ct-spec"},el("code",{text:"codex mcp login "+tool.setup.name+
        (tool.setup.name==="airtable" ? " --oauth-client-registration dcr" : "")})),
      small("Rescan after adding the server. If the browser didn’t open, choose Sign in with Codex on the next screen. Bind the connector to this project after sign-in."),
      footer(button("Close","ct-btn",()=>modal.close()),primary("Rescan",()=>rescanRoute(tool,true))));
  }

  function openRoute(tool, edit) {
    const agent = tool.kind==="agent";
    const error = alert();
    const choices = tool.options || [];
    const check = button("Rescan","ct-btn",()=>rescanRoute(tool,edit),icon("again",14),"Rescan");
    const remove = button("Disconnect","ct-link ct-danger",()=>confirmRemoval(tool,()=>openProvider(tool)));
    const setup = /^https:\/\//.test(tool.docs) && el("a",{class:"ct-link ct-docs",href:tool.docs,
      target:"_blank",rel:"noopener noreferrer",text:"Setup guide ↗"});
    const login=tool.login && button("Sign in with Codex","ct-btn",()=>detail(logo(tool),"Sign in to "+tool.name+"?", "Codex on this Mac",
      el("div",{class:"ct-spec"},el("code",{text:tool.login.url})),
      small("Terminal will start sign-in for the existing Codex connector. Review access in your browser. This sign-in applies to Codex across projects."),
      error,footer(button("Back","ct-btn",()=>openRoute(tool,edit)),primary("Sign in",()=>save(tool,"login",error)))));
    const blender=tool.id==="blender";
    const scene=blender && providers.find(p=>p.id==="agent-blender");
    const show = (...body) => detail(logo(tool),tool.name,project.name + (agent ? " · Agent connector" : " · Mac app"),
      small(tool.help),
      !agent && tool.installed && button("Control on this Mac","ct-method",()=>appPanel(tool),
        el("span",{class:"ct-name"},el("strong",{text:"Find app commands"}),el("small",{text:"Assign a running app to use its commands."})),icon("right",14)),
      blender && el("div",{class:"ct-spec"},el("strong",{text:"Scene access"}),
        scene ? button("Choose Blender MCP","ct-btn",()=>openProvider(scene)) :
          small("No Blender MCP connector detected. Enable the add-on in Blender and register its server in your agent as blender, then rescan."),
        !scene && el("details",{},el("summary",{class:"ct-link",text:"How to set up scene access"}),
          small("One option is MCP for Blender, a third-party add-on that can run code. Review its permissions before installing."),
          el("a",{class:"ct-link ct-docs",href:"https://github.com/ahujasid/mcp-for-blender#quickstart",target:"_blank",rel:"noopener noreferrer",text:"MCP for Blender setup guide ↗"}),
          small("In Blender’s 3D viewport, press N and open MCP for Blender. Start the server if needed. Return here to rescan and choose the agent for this project.")),
        !scene && tool.installed && check),
      ...body);
    if (tool.connected && !edit) {
      return show(tool.label && el("p",{class:"ct-account",text:tool.label}),
        agent && small("Agent selected for this project. The first request checks access."),error,footer(remove,
        login,agent && button("Change","ct-btn",()=>openRoute(tool,true)),
        agent && routing && routeView?.options.some(p=>p.id===tool.id) &&
          button("Use in Studio","ct-btn",()=>chooseProvider(tool.id)),
        agent ? primary(tool.id==="agent-blender"?"Review scene check":"Open chat draft",()=>{modal.close();openAgent(tool.id,tool.bindingId);}) :
          primary("Open app",()=>save(tool,"open",error))));
    }
    if (!agent) return show(!tool.installed && small("Install " + tool.name + " on this Mac, then rescan."),
      error,footer(tool.saved&&remove,setup,tool.installed ? primary("Add launch shortcut",()=>save(tool,"connect",error,{})) : check));

    const choice = el("select",{class:"ct-select",name:"connector","aria-label":"Agent connector"},
      option("","Choose a connector…"),choices.map(item=>option(item.id,item.label)));
    const bind = primary("Bind",()=>choice.value && save(tool,"connect",error,{connector:choice.value,...(tool.addTo?{category:tool.addTo}:{})}));
    bind.disabled = true;
    choice.onchange = () => {bind.disabled=!choice.value;};
    if(choices.length===1 && ["agent-blender","agent-promptwatch"].includes(tool.id)){
      choice.value=choices[0].id;
      choice.onchange();
    }
    // Through Claude, without a Terminal: the app adds the connector to Claude and opens the sign-in in the browser.
    const claude = tool.through?.find(way=>way.program==="claude");
    const service = tool.name.replace(/ via agent$/,"");
    const viaClaude = claude && button(claude.registered ? "Sign in through Claude" : "Connect through Claude",
      choices.length ? "ct-link" : "ct-btn ct-primary",
      ()=>detail(logo(tool),(claude.registered ? "Sign in to " : "Connect ")+service+" through Claude?","Claude on this Mac",
        el("div",{class:"ct-spec"},el("strong",{text:service+" · its own connector"}),el("code",{text:claude.url})),
        small(claude.registered ? "Sign in using your browser. Claude can use this account across projects on this Mac." :
          "Claude adds this connector for all projects on this Mac and opens your browser to sign in. You choose the project binding afterward."),
        error,footer(button("Back","ct-btn",()=>openRoute(tool,edit)),primary(claude.registered ? "Sign in" : "Connect",()=>save(tool,"connect-claude",error,{registered:claude.registered})))));
    const add = tool.setup && button("Set up in Codex",choices.length || viaClaude ? "ct-link" : "ct-btn ct-primary",
      ()=>confirmSetup(tool,()=>openRoute(tool,edit)));
    const custom = tool.custom && button("Add MCP server",choices.length ? "ct-link":"ct-btn ct-primary",
      ()=>customSetup(tool,()=>openRoute(tool,edit)));
    show(tool.problem && small(tool.problem), choices.length ? el("label",{class:"ct-field"},"Agent connector",choice) :
      tool.id==="agent-blender" ? small("Start the Blender add-on and enable the matching MCP connection in your agent, then rescan.") :
      small(viaClaude ? "Connect through Claude using your browser, or rescan for an existing connector." :
        tool.setup ? "Set up a new Codex connection or rescan for an existing one." :
        tool.custom ? "Add your own remote MCP server, or configure a connector in your agent and rescan." : "Configure the service in your agent’s MCP settings, then rescan."),
      login && small("If you haven’t signed in yet, finish Codex sign-in in the browser before binding this project."),
      error,footer(tool.saved&&!tool.connected&&remove,setup,edit && tool.connected && button("Cancel","ct-link",()=>openProvider(tool)),
        button("On this Mac","ct-link",showMac,"Agent sharing"),check,add,login,custom,viaClaude,choices.length>0 && bind));
  }

  // Promptwatch project discovery is read-only. The local service keeps the
  // checked key briefly. Only a project choice and a ticket come back to it.
  function promptwatchSetup(tool,edit,notice) {
    const error=alert();
    const input=el("input",{class:"ct-input",type:"password",name:"token","aria-label":"API key",
      autocomplete:"off",autocapitalize:"off",spellcheck:"false",placeholder:"Paste a Promptwatch API key",required:true});
    const submit=text=>el("button",{class:"ct-btn ct-primary",type:"submit",text});
    const form=el("form",{class:"ct-form",method:"post",autocomplete:"off",novalidate:true},
      el("label",{class:"ct-field"},"API key",input),error,
      footer(el("a",{class:"ct-link ct-docs",href:tool.docs,target:"_blank",rel:"noopener noreferrer",text:"Setup guide ↗"}),
        edit ? button("Cancel","ct-btn",()=>openProvider(tool)) : cancel(),submit("Check key")));
    form.onsubmit=async event=>{
      event.preventDefault();
      if(pending)return;
      const token=input.value.trim();
      if(!token){message(error,"Enter a Promptwatch API key.");input.focus();return;}
      input.value="";
      busy(true);
      message(error,"Checking the key and loading projects…");
      let result;
      try{
        result=await api(path,{id:tool.id,action:"promptwatch-check",values:{token}});
        if(!result?.session || !Array.isArray(result.choices) || !result.choices.length)
          throw new Error("Promptwatch didn’t return any projects. Check access and try again.");
      }catch(err){
        message(error,err.message || "Couldn’t verify the key. Try again.");
        return;
      }finally{busy(false);}
      const {session,choices,keyType,expiresInMs}=result;
      let timer,expired=false;
      const cleanup=()=>{
        clearTimeout(timer);
        modal.removeEventListener?.("close",release);
      };
      const release=()=>{
        cleanup();
        void api(path,{id:tool.id,action:"promptwatch-cancel",values:{session}}).catch(()=>{});
      };
      if(!modal.open || form.isConnected===false)return release();
      modal.addEventListener("close",release,{once:true});
      const change=()=>{release();promptwatchSetup(tool,edit);};
      const expire=()=>{
        expired=true;
        if(pending || !modal.open || !review.isConnected)return;
        cleanup();
        promptwatchSetup(tool,edit,"The key check expired. Enter your key again to continue.");
      };
      const org=keyType==="organization";
      const select=org && el("select",{class:"ct-select",name:"projectId","aria-label":"Promptwatch project"},
        option("","Choose a project…"),choices.map(row=>option(row.value,row.label)));
      if(org && choices.length===1)select.value=choices[0].value;
      else if(org && choices.some(c=>c.value===tool.values?.projectId))select.value=tool.values.projectId;
      error.hidden=true;
      const review=el("form",{class:"ct-form",method:"post",autocomplete:"off",novalidate:true},
        el("span",{class:"ct-ready",text:org?"Organization key verified":"Project key verified"}),
        org ? el("label",{class:"ct-field"},"Promptwatch project",select) :
          el("div",{class:"ct-spec"},small("Promptwatch project"),el("strong",{text:choices[0].label})),
        small(tool.report?.metrics ? "We’ll test your current report before replacing the key. If the test fails, your existing connection and report stay in place." :
          "Save this key on this Mac for "+project.name+". Choose what to report in Growth."),
        error,footer(button("Change key","ct-link",change),cancel(),submit("Connect")));
      review.onsubmit=async e=>{
        e.preventDefault();
        if(pending)return;
        if(org && !select.value){message(error,"Choose the Promptwatch project to connect.");select.focus();return;}
        const status=await save(tool,"promptwatch-connect",error,{session,projectId:org?select.value:""});
        if(!review.isConnected)cleanup();
        else if(expired || status==="expired")expire();
      };
      detail(logo(tool),tool.name,project.name+" · Read only",review);
      if(Number.isFinite(expiresInMs) && expiresInMs>0)timer=setTimeout(expire,expiresInMs);
      if(org)select.focus();
    };
    detail(logo(tool),tool.name,project.name+" · Read only",small(tool.help),form);
    if(notice)message(error,notice);
    input.focus();
  }

  function openProvider(tool, edit = false, serviceAccount = false) {
    if (tool.kind==="mac" || tool.kind==="agent") return openRoute(tool,edit);
    const error = alert();
    const name = project.name;
    if (tool.connected && !edit) {
      const report = tool.report || {};
      const when = Date.parse(tool.syncedAt);
      const stamp = Number.isFinite(when) && new Date(when).toLocaleString(undefined,{
        month:"short",day:"numeric",hour:"numeric",minute:"2-digit",
      });
      const configurable = Boolean(tool.reportSpec || tool.projectPicker);
      const needsReport = configurable && !report.metrics;
      const open = openGrowth && (needsReport || Object.keys(report.metrics || {}).length);
      const issue = tool.problem && !configurable;
      const details = (report.details || []).map(item=>el("div",{class:"ct-fact"},
        el("strong",{text:item.title}), small(item.detail)));
      detail(logo(tool),tool.name,name,
        el("div",{class:"ct-status"},
          el("span",{class:issue ? "ct-warning" : "ct-ready",text:issue ? "Needs attention" : "Connected"}),
          needsReport ? small("No report yet") : stamp && small("Last sync · " + stamp)),
        tool.label && el("p",{class:"ct-account",text:tool.label}),
        tool.oauth && small(tool.authMethod==="oauth"?"Google account · Read only":"Service account · Read only"),
        tool.problem ? el("small",{class:"ct-warning",text:(configurable?(needsReport?"Report failed · ":"Refresh failed · "):"")+tool.problem}) :
          needsReport && small("Choose the data and date range in Growth."),
        details.length > 0 && el("div",{class:"ct-spec ct-facts"},details),
        tool.agentApi && agentAccess(tool,error),
        error,
        footer(button("Disconnect","ct-link ct-danger",()=>confirmRemoval(tool,()=>openProvider(tool))),
          button("Edit connection","ct-link",()=>openProvider(tool,true)),
          !needsReport && button("Refresh","ct-btn",()=>save(tool,"refresh",error),icon("again",14),"Refresh"),
          Boolean(open) && primary(needsReport?"Build report":"Open in Growth",()=>{modal.close();openGrowth(tool.id);})));
      return;
    }

    if(tool.id==="promptwatch" && tool.projectPicker)return promptwatchSetup(tool,edit);
    if(tool.oauth && !serviceAccount) return googleConnect({
      tool,project,el,logo,small,alert,modal,detail,button,footer,primary,api,path,save,
      back:()=>edit ? openProvider(tool) : modal.close(),
      manual:()=>openProvider(tool,edit,true),
      configured:()=>{for(const p of providers)if(p.oauth)p.oauth.configured=true;update();}
    });

    // Build each form from the server's allowlist. Secrets are write-only
    // and never appear in a field's value attribute or browser storage.
    const controls = tool.fields.map(field=>{
      const attrs = {class:"ct-input",name:field.id,required:!field.optional,autocomplete:"off",
        autocapitalize:"off",spellcheck:"false",placeholder:field.placeholder,"aria-label":field.label};
      const secret = field.secret || field.type==="password";
      const input = field.options
        ? el("select",{...attrs,class:"ct-select"},field.options.map(value=>option(value,value)))
        : field.type==="textarea"
          ? el("textarea",{...attrs,rows:4,"data-secret":secret})
          : el("input",{...attrs,type:secret ? "password" : "text"});
      if (!secret && tool.values?.[field.id] != null) input.value = tool.values[field.id];
      return {field,secret,input};
    });
    const docs = /^https:\/\//.test(tool.docs) && el("a",{class:"ct-link ct-docs",href:tool.docs,
      target:"_blank",rel:"noopener noreferrer",text:"Setup guide ↗"});
    const form = el("form",{class:"ct-form",method:"post",autocomplete:"off",novalidate:true},
      controls.map(({field,input})=>el("label",{class:"ct-field"},field.label,input)),
      controls.some(c=>c.secret) && small("Credentials are stored securely on this Mac for this project."),
      error, footer(docs,edit ? button("Cancel","ct-btn",()=>openProvider(tool)) : cancel(),
        el("button",{type:"submit",class:"ct-btn ct-primary",text:edit ? "Save changes" : "Connect"})));
    form.onsubmit = event=>{
      event.preventDefault();
      if (pending) return;
      const empty = controls.find(({field,input})=>!field.optional && !input.value.trim());
      if (empty) {
        error.hidden = false;
        error.textContent = "Enter " + empty.field.label + " to continue.";
        empty.input.focus();
        return;
      }
      const values = Object.fromEntries(controls.map(({field,input})=>[field.id,input.value.trim()]));
      for (const {secret,input} of controls) if (secret) input.value = "";
      return save(tool,"connect",error,values);
    };
    detail(logo(tool),tool.name,name,small(tool.help),form,
      tool.oauth && button("Back to Google sign-in","ct-link",()=>openProvider(tool,edit)));
    controls[0]?.input.focus();
  }

  function showTool(tool, group, setDefault = false) {
    const connected = isReady(tool);
    const computer = tool.id === "computer";
    const install = needsInstall(tool);
    const current = preview.defaults[group.title] === tool.id;
    const method = tool.routes && el("select", { class: "ct-select", "aria-label": "Connection method" },
      tool.routes.map(route => option(route, route)));
    const billing = small("");
    if (method) {
      method.value = methodOf(tool);
      method.onchange = () => {
        billing.textContent = method.value === "API key"
          ? "The key owner pays for API usage. This preview needs no key."
          : tool.id === "flora" ? "The selected FLORA workspace pays for generations."
          : "Sign in with " + tool.name + " to use the credits on your account.";
      };
      method.onchange();
    }
    const permissions = el("select", { class: "ct-select", "aria-label": "Access" },
      option("read", computer ? "View only" : "Read only"),
      option("ask", "Ask before actions"));
    permissions.value = preview.access[tool.id] || (computer ? "read" : "ask");
    const action = el("div", { class: "ct-capability" }, icon("check", 15), tool.action);
    const reflect = () => {
      action.hidden = permissions.value === "read";
    };
    permissions.onchange = reflect;
    reflect();
    const makeDefault = el("input", { type: "checkbox", checked: setDefault || current });
    const save = () => {
      preview.access[tool.id] = permissions.value;
      if (method) (preview.methods ??= {})[tool.id] = method.value;
      if ((!tool.custom || group.providerGroup) && !computer) {
        if (makeDefault.checked) preview.defaults[group.title] = tool.id;
        else if (current) delete preview.defaults[group.title];
      }
      commit(tool.name + (connected ? " updated" : " connected"), "Manage " + tool.name);
    };
    const remove = () => {
      delete preview.access[tool.id];
      if (preview.methods) delete preview.methods[tool.id];
      if (current) delete preview.defaults[group.title];
      if (tool.custom) preview.custom.splice(preview.custom.indexOf(tool), 1);
      commit(tool.name + " disconnected", tool.custom
        ? group.providerGroup ? "Add custom provider for " + group.title : "Add custom tool"
        : "Connect " + tool.name);
    };
    const setup = {
      "Mac app": "Pair the desktop app with Studio. Work on a copy of the selected document.",
      "Local project": "Choose a project folder to make its compositions available to Studio.",
      "API key": "The live setup would ask for a provider key. This preview skips credentials and charges.",
      "Account": "The live setup would ask you to sign in and choose what to share.",
      "Computer use": "Choose a window before each session. You can stop at any time. This preview cannot see or control your Mac.",
    };
    const field = el("label", { class: "ct-permission" }, "Access", permissions);
    const description = install ? "First install " + tool.name + " on this Mac. You can then pair it with Studio."
      : connected ? (computer ? setup[tool.route] : "Access applies only to this preview.")
      : tool.setup || setup[tool.route];
    const intro = [method ? group.title : tool.route, connected ? "Connected" : isInstalled(tool) ? "Installed" : null].filter(Boolean).join(" · ");
    const simulate = () => {
      preview.installed.push(tool.id);
      commit(tool.name + " installed in preview", "Connect " + tool.name);
      showTool(tool, group, setDefault);
    };
    detail(logo(tool), tool.name, intro,
      small(description),
      el("div", { class: "ct-spec" },
        method && el("label", { class: "ct-permission" }, "Connect with", method),
        method && billing,
        !install && field,
        el("div", { class: "ct-capability" }, icon("check", 15), tool.read),
        action),
      !install && !computer && (!tool.custom || group.providerGroup) && el("label", { class: "ct-pin" }, makeDefault, "Use by default for " + group.title),
      small(install ? "Simulated installation. No files will be downloaded." : "Preview only. No external access is granted."),
      footer(connected ? button(tool.custom ? "Remove tool" : "Disconnect", "ct-link ct-danger", remove) : cancel(),
        install ? primary("Simulate install", simulate) : primary(connected ? "Save changes" : "Connect in preview", save)));
  }

  function addCustom(group) {
    const provider = Boolean(group?.providerGroup);
    const name = el("input", { class: "ct-input", required: true, maxlength: "40", placeholder: provider ? "My studio" : "Campaign library", autocomplete: "off" });
    const route = el("select", { class: "ct-select" }, provider && option("HTTPS API", "HTTPS API"), option("Remote MCP", "Remote MCP"), option("Local MCP", "Local MCP"));
    const tasks = group?.providerGroup === "photo"
      ? ["Edit a photo", "Upscale an image", "Remove a background"]
      : ["Generate images and video", "Generate images", "Generate video"];
    const task = el("select", { class: "ct-select" }, tasks.map(text => option(text, text)));
    const address = el("input", { class: "ct-input", required: true, autocomplete: "off", spellcheck: "false" });
    const prompt = el("span");
    const configure = () => {
      const local = route.value === "Local MCP";
      const api = route.value === "HTTPS API";
      prompt.textContent = local ? "Path to executable" : api ? "API base URL" : "Server URL";
      address.placeholder = local ? "/path/to/server" : api ? "https://example.com/v1" : "https://example.com/mcp";
      address.value = "";
      address.setCustomValidity("");
    };
    route.onchange = configure;
    configure();
    name.oninput = () => name.setCustomValidity("");
    address.oninput = () => address.setCustomValidity("");
    const submit = el("button", { type: "submit", class: "ct-btn ct-primary", text: "Add to preview" });
    const field = (title, control) => el("label", { class: "ct-field" }, title, control);
    const form = el("form", { class: "ct-form" }, field(provider ? "Provider name" : "Tool name", name),
      provider && field("Use for", task), field("Connection", route), field(prompt, address),
      small("Use a sample address without secrets. This preview discards the address and never contacts the service or runs code."),
      footer(cancel(), submit));
    form.onsubmit = event => {
      event.preventDefault();
      const label = name.value.trim();
      if (!label || [...catalog, ...preview.custom].some(tool => tool.name.toLowerCase() === label.toLowerCase())) {
        name.setCustomValidity("Enter a unique tool name.");
        return name.reportValidity();
      }
      const value = address.value.trim();
      if (route.value !== "Local MCP") {
        try {
          const url = new URL(value);
          if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error();
        } catch {
          address.setCustomValidity("Use an HTTPS address without credentials, query or fragment.");
          return address.reportValidity();
        }
      } else if (!/^\/[^\n]+[^/\s]$/.test(value)) {
        address.setCustomValidity("Use an absolute path to an executable.");
        return address.reportValidity();
      }
      const tool = { custom: true, name: label, route: route.value, id: "custom-" + crypto.randomUUID(),
        category: group?.title || "Custom",
        read: provider ? "Review the selected inputs" : "Read resources shared by this server",
        action: provider ? task.value + " with your approval" : "Run individual tools with your approval" };
      preview.custom.push(tool);
      preview.access[tool.id] = provider ? "ask" : "read";
      search.value = "";
      if (!provider || filter.value !== "Studio providers") filter.selectedIndex = 0;
      commit(label + " added to preview", "Manage " + label);
      seat.querySelector('[data-id="' + tool.id + '"]')?.scrollIntoView({ block: "nearest" });
    };
    detail(logo({}), provider ? "Add custom provider" : "Add custom tool", group?.title || "Model Context Protocol", form);
    name.focus();
  }

  update();
  if (desktop) void readProviders();
  requestAnimationFrame(() => {
    if (!root.isConnected) return;
    const nav = root.closest(".settings-shell")?.querySelector(".settings-nav");
    const selected = nav?.querySelector('[aria-current="true"]');
    if (selected && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = Math.max(0, selected.offsetLeft - (nav.clientWidth - selected.offsetWidth) / 2);
    }
  });
  return root;
}
