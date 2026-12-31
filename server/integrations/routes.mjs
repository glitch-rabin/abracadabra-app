import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {columns,desktopColumns} from "../../web/ui/tool-catalog.js";
import {privateStore} from "./service.mjs";
import {connectionCategories} from "../../web/ui/connection-groups.js";
import {customTarget} from "../../web/ui/mcp-setup.js";
import {setupFor,runSetup} from "./setup.mjs";

const normalized=key=>key.toLowerCase().replace(/[^a-z0-9]/g,"");
const keyOf=(name,agent)=>createHash("sha256").update(JSON.stringify([name,agent])).digest("hex").slice(0,24);
const aliases={
  drive:["gdrive","googledrive","googleworkspace"],slides:["googleslides","googleworkspace"],
  sheets:["googlesheets","gsheets","googleworkspace"],gmail:["gmail","googleworkspace"],
  computer:["computeruse","macosuse","macosautomation"],analytics:["googleanalytics","ga4"],
  "search-console":["gsc","googlesearchconsole"],"meta-ads":["facebookads"],frameio:["frameio"],
  fal:["falai"],magnific:["freepik"],topaz:["topazlabs"],flora:["florafauna"],
};
const geo={
  promptwatch:{docs:"https://promptwatch.com/docs/mcp/setup",read:"Compare brand visibility and cited domains for tracked prompts."},
  searchable:{docs:"https://www.searchable.com/features/mcp",read:"Compare brand mentions, competitors and cited sources in AI answers."},
  profound:{docs:"https://mcp.tryprofound.com/",read:"Compare visibility and citation share by answer engine. Identify sources behind any changes."},
};
const registered=(sources,name)=>sources.some(s=>s.name===name && s.from.some(f=>f.program==="codex"));
// A program's own entry decides eligibility. The combined row might describe
// another agent's URL. Do not offer global sign-in over a project override.
function claudeOffer(sources,definition,folder) {
  const entries=sources.filter(s=>s.name===definition.name)
    .flatMap(s=>s.from.filter(f=>f.program==="claude"));
  if(entries.some(f=>f.scope && folder && path.resolve(f.scope)===path.resolve(folder)))return;
  const global=entries.filter(f=>!f.scope);
  if(global.length && (global.length!==1 || global[0].enabled!==true || global[0].vendorLogin!==true))return;
  return {program:"claude",name:"Claude",url:definition.url,registered:global.length===1};
}
const fail=(message,status=400)=>Object.assign(new Error(message),{safe:true,status});
function matches(id,name) {
  const words=name.toLowerCase().split(/[^a-z0-9]+/g).filter(Boolean);
  const bare=normalized(name).replace(/^mcpserver|^mcp|mcpserver$|mcp$/g,"");
  if(id==="blender")return bare==="blender" || normalized(name)==="mcpforblender";
  return [id,...(aliases[id]||[])].map(normalized).some(k=>k===bare || (k.length>3 && words.includes(k)));
}
function agentBinding(options,saved) {
  const choice=options.find(c=>c.id===saved?.connector);
  return {
    connected:!!choice,label:choice?.label || "",bindingId:saved?.connector ?? null,
    options:options.map(({id,label})=>({id,label})),
    ...(saved && !choice ? {problem:"Connector unavailable. Rescan or bind another agent."} : {}),
  };
}
// An association selects an agent that already owns this connector or receives it
// by an existing opt-in. Saving a route never grants a connector to other agents.
export function createRoutes({home,mac,connectors,members,providers,folderOf,setup,claude}) {
  const data=privateStore(home);
  const direct=new Set(providers.map(i=>i.id));
  const native=new Set(desktopColumns.flat().flatMap(g=>g.tools.map(t=>t.id)));
  const tools=columns.flat().flatMap(g=>g.tools.map(({id,name,asset,route})=>({id,name,asset,group:g.title,route})));
  const key=(project,id)=>project.id+"|route|"+id;
  const customIndex = project => key(project,"category-index");
  function customRows(project) {
    const rows=data.get(customIndex(project))?.rows;
    return Array.isArray(rows) ? rows : [];
  }
  function savedRoute(project,id) {
    return id.startsWith("bound-") ? customRows(project).find(row=>row.id===id) : data.get(key(project,id));
  }
  function state(project,scope="all") {
    const onlyVisibility=scope==="visibility";
    const folder=folderOf(project);
    const agents=[...members.values()].filter(a=>a.kind==="acp" && !["missing","off","sign-in"].includes(a.status));
    const shared=new Set(connectors.list(agents).filter(c=>c.on).map(c=>c.name));
    const sources=connectors.find();
    const choices=[];
    for(const source of sources) {
      if (source.share==="off" || !/^[a-z0-9_.:-]{1,96}$/i.test(source.name)) continue;
      for(const a of agents) {
        const local=source.from.filter(f=>f.program===a.program && (!f.scope || (folder && path.resolve(f.scope)===path.resolve(folder))));
        const scoped=local.filter(f=>f.scope);
        const relevant=scoped.length?scoped:local;
        if(relevant.some(f=>f.enabled===false))continue;
        const own=relevant.length>0;
        const allowed=shared.has(source.name) && source.share==="yes" &&
          (source.kind==="local" || a.takes(source.transport)===true);
        if(own || allowed)choices.push({id:keyOf(source.name,a.id),label:source.name+" · "+a.name,agent:a.id,server:source.name});
      }
    }
    const installed=scope==="all"?mac.list():[];
    const routes=[];
    for(const tool of [...tools,{id:"custom",group:"Custom",name:"Custom MCP connector"}]){
      const {id,name,group,asset}=tool;
      if(native.has(id) || (onlyVisibility && !Object.hasOwn(geo,id))) continue;
      const isMac=tool.route==="Mac app";
      const options=choices.filter(c=>id==="custom" || matches(id,c.server));
      const definition=setupFor(id);
      // Direct integrations retain their own status. When an agent can work
      // with the same service, offer the alternate connection independently.
      if(id!=="topaz" && direct.has(id) && !options.length && !definition && !data.get(key(project,"agent-"+id))) continue;
      const route={id:direct.has(id)?"agent-"+id:id,name:direct.has(id)?name+" via agent":name,
        group:direct.has(id)?"Agent connections":group,asset,kind:isMac?"mac":"agent"};
      const saved=data.get(key(project,route.id));
      route.saved=!!saved;
      if(isMac) {
        const app=installed.find(i=>i.id===id);
        route.installed=!!app?.installed;
        route.connected=!!(saved && route.installed);
        if(saved && !route.installed)route.problem="App unavailable. Reinstall or disconnect.";
        route.label="Open on this Mac";
        route.help="Launch "+name+" from this project. This grants no file access or control of the app.";
        // Launching Blender and binding a scene connector are separate permissions.
        // Only expose an existing agent registration, never a URL or installation flow.
        if(id==="blender"){
          const binding=data.get(key(project,"agent-blender"));
          if(options.length || binding)routes.push({
            id:"agent-blender",name:"Blender via agent",group:"Agent connections",asset,kind:"agent",
            saved:!!binding,...agentBinding(options,binding),
            help:"Choose an existing Blender MCP connector for this project. Open Blender and start its add-on before sending the scene check.",
          });
        }
      } else {
        Object.assign(route,agentBinding(options,saved));
        route.help=id==="custom"?"Choose a connector already available to an agent on this Mac. This project will use that agent for new drafts.":
          id==="computer"?"Use a separately configured computer-use connector through an agent. Its permissions are managed by the connector.":
          "Use "+name+" through an agent’s existing MCP connection. Binding chooses the agent for drafts. The agent checks account access when you send.";
        if(definition && !registered(sources,definition.name))route.setup=definition;
        // Through Claude, without a Terminal (claude-setup.mjs). Offered only when Claude is one of your agents.
        if(definition && typeof claude==="function" && agents.some(a=>a.program==="claude")) {
          const offer=claudeOffer(sources,definition,folder);
          if(offer)route.through=[offer];
        }
        // Verify the Codex registration itself, even when several agents
        // registered the same name. The merged source URL can belong to another agent.
        if(definition && sources.some(s=>s.name===definition.name &&
          s.from.some(f=>f.program==="codex" && f.enabled!==false && f.vendorLogin===true))) {
          route.login=definition;
        }
        if(geo[id]){
          route.help=geo[id].read+" Use a signed-in agent for this project. The first request checks access.";
          route.keywords="GEO AEO SEO AI search visibility mentions citations OAuth";
          route.docs=geo[id].docs;
        }
        if(!definition && id!=="computer" && !registered(sources,id+"-mcp"))route.custom=id;
      }
      routes.push(route);
    }
    if (!onlyVisibility) for (const row of customRows(project)) {
      routes.push({id:row.id,name:row.name,group:row.category,category:row.category,kind:"agent",saved:true,
        ...agentBinding(choices,row),help:"A project shortcut to an existing agent connector. Run a read-only check to verify access."});
    }
    return {routes,choices};
  }
  async function act(project,{id,action,values={},bindingId}) {
    const {routes,choices}=state(project);
    const route=routes.find(r=>r.id===id);
    if(!route)throw fail("This tool is unavailable.",404);
    const storage=key(project,id);
    // The agent selected when the sheet opened must still own this shortcut.
    // Adding an independent custom shortcut does not alter the default.
    const adding=id==="custom" && action==="connect" && values?.category!==undefined;
    if(!adding && route.kind==="agent" && bindingId!==undefined && bindingId!==route.bindingId &&
        ["connect","disconnect","draft"].includes(action))
      throw fail("This connection changed. Reopen it to check the current agent before trying again.",409);
    if (route.category || adding) {
      const rows=customRows(project);
      const persist=rows=>data.set(customIndex(project),{rows});
      if (route.category && action==="disconnect") {
        persist(rows.filter(row=>row.id!==id));
        return {ok:true};
      }
      if (action==="connect") {
        const category=route.category || values?.category;
        if(!connectionCategories.includes(category))throw fail("Choose a connection category.");
        const choice=choices.find(c=>c.id===values?.connector);
        if(!choice)throw fail("Choose an available agent connection.",409);
        const duplicate=rows.find(r=>r.category===category && r.connector===choice.id);
        if(duplicate && duplicate.id!==id)throw fail("This connector is already in the category.",409);
        if(!route.category && rows.length>=100)throw fail("Remove an unused connection first.",409);
        const row={id:route.category ? id : "bound-"+randomUUID(), category,
          name:choice.server, connector:choice.id};
        if (!route.category && rows.some(r=>r.id===row.id))throw fail("Choose another connector or edit the existing shortcut.",409);
        persist([...rows.filter(r=>r.id!==row.id),row]);
        return {ok:true,route:row.id};
      }
    }
    if(action==="disconnect"){data.set(storage,null);return {ok:true}}
    if(action==="register" && route.custom) {
      const target=customTarget(route.custom,values);
      if(registered(connectors.find(),target.name))throw fail("This name is already in Codex. Rescan or choose another name.",409);
      if(typeof setup!=="function")throw fail("Codex setup is unavailable.",503);
      try{await setup(target.name,target.url,true)}
      catch(e){if(e?.safe===true)throw e;throw fail("Couldn’t open Codex setup.",502)}
      return {ok:true};
    }
    if(action==="login" && route.login) {
      if(typeof setup!=="function")throw fail("Codex sign-in is unavailable.",503);
      try{await setup(route.login.name,route.login.url,false,true)}
      catch(e){if(e?.safe===true)throw e;throw fail("Couldn’t start Codex sign-in.",502)}
      return {ok:true};
    }
    if(action==="setup" && route.setup) {
      await runSetup(id.replace(/^agent-/,""),{exists:registered(connectors.find(),route.setup.name),run:setup});
      return {ok:true};
    }
    // Registers the connector in Claude and opens its sign-in. It binds nothing: choosing the connector for
    // this project stays its own step, after the sign-in.
    if(action==="connect-claude") {
      if(!route.through?.length)throw fail("This action is not available.");
      const target=route.through[0];
      if(values?.registered!==target.registered)
        throw fail("This connection changed. Review the Claude registration before trying again.",409);
      try{await claude(setupFor(id.replace(/^agent-/,"")).name,target.url,{onlyLogin:target.registered})}
      catch(e){if(e?.safe===true)throw e;throw fail("Couldn’t start the connection through Claude. Try again.",502)}
      return {ok:true};
    }
    if(action==="connect"){
      if(route.kind==="mac"){
        if(!route.installed)throw fail("Install this app before connecting.",409);
        data.set(storage,{enabled:true});
      } else {
        if(!route.options.some(c=>c.id===values?.connector))throw fail("Choose an available connector for this tool.",409);
        data.set(storage,{connector:values.connector});
      }
      return {ok:true};
    }
    if(!route.connected)throw fail("Connect this tool first.",409);
    if(action==="open" && route.kind==="mac"){await mac.open(id);return {ok:true}}
    if(action==="draft" && route.kind==="agent"){
      const current=choices.find(c=>c.id===savedRoute(project,id)?.connector);
      if(!current)throw fail("This connector is unavailable.",409);
      if(id==="agent-blender")return {agent:current.agent,text:
        "Use only the "+current.server+" connector’s read-only inspection tools to check the active Blender scene. "+
        "Report the scene name, object count, active camera and render resolution. If the connector is unavailable "+
        "or a detail cannot be read, tell me what is missing. Do not run scripts, edit the scene, render or save files."};
      const search=geo[id.replace(/^agent-/,"")];
      const text="Use the "+current.server+" connector. Check which account and actions are available. Keep this read-only and ask before making changes.";
      return {agent:current.agent,text:search ? text+" If more than one brand or project is available, ask me which to use. "+
        search.read+" Compare the last 28 complete days with the preceding 28 days. Give dates, markets, denominators and example source URLs. Flag any gaps." : text};
    }
    throw fail("This action is not available.");
  }
  function resolve(project,routeId,optionId){
    const {routes,choices}=state(project);
    const route=routes.find(r=>r.id===routeId && r.kind==="agent");
    if(!route || (optionId!==undefined && routeId!=="custom"))return null;
    const id=optionId??savedRoute(project,routeId)?.connector;
    if(!id || !route.options.some(o=>o.id===id))return null;
    const current=choices.find(c=>c.id===id);
    return current ? {agent:current.agent,server:current.server,id} : null;
  }
  function agentLabels(project){
    return state(project,"agents").routes.filter(r=>r.kind==="agent" && r.saved)
      .map(({id,name,asset,label,problem})=>({id,name,asset,label,agent:true,attention:Boolean(problem)}));
  }
  return {list:project=>state(project).routes,visibility:project=>state(project,"visibility").routes,agentLabels,act,resolve};
}
