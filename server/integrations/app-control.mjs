// Session-bound control of one running process per project. Neither page nor
// agent chooses a process ID, script, key combination, menu path or executable.
import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {privateStore} from "./service.mjs";

const execute = promisify(execFile);
const helper = fileURLToPath(new URL("../../build/app-control", import.meta.url));
const validBundle = id => typeof id === "string" && /^[a-z0-9][a-z0-9_.-]{0,254}$/i.test(id);
const commands = new Map([
  ["focus", "Bring to front"], ["minimize", "Minimize window"], ["restore", "Restore a minimized window"],
  ["zoom", "Toggle window zoom"], ["zoomIn", "Zoom in"], ["zoomOut", "Zoom out"],
]);
const failure = (status, message) => Object.assign(new Error(message), {status, safe:true});
const unavailable = "Mac app control is unavailable. Check the desktop installation and try again.";
const changed = "The selected app changed. Refresh the list and assign it again.";
const permission = "Allow Accessibility in System Settings under Privacy & Security, then refresh.";
const errors = new Map([
  ["changed", [409, changed]],
  ["permission", [403, permission]],
  ["unsupported", [409, "This action is no longer available. Check the app window and refresh."]],
  ["failed", [409, "The app couldn’t complete that action. Check its current window and try again."]],
  ["settings", [409, permission]],
]);

async function native(operation, ...args) {
  if (process.platform !== "darwin" || process.env.ABRACADABRA_NO_OPEN) throw new Error();
  const {stdout} = await execute(helper,[operation,...args],{
    encoding:"utf8", timeout:6000, killSignal:"SIGKILL", maxBuffer:256 * 1024,
    // The helper does not need developer credentials or provider tokens.
    env:{PATH:"/usr/bin:/bin", LANG:"en_US.UTF-8"},
  });
  return JSON.parse(stdout);
}

export function createAppControl({home, run = native, clock = Date.now}) {
  const store = privateStore(home);
  const pending = new Set();
  // Only the helper resolves accessibility elements and editor shortcuts.
  // One short-lived snapshot per project. The browser/agent gets opaque handles,
  // never selectors, raw helper IDs, a key sequence or a command interpreter.
  const catalogs=new Map();
  const lifetime=2*60_000;
  const expired="That control list changed or expired. Find the command again.";
  function clear(k){
    clearTimeout(catalogs.get(k)?.timer);
    catalogs.delete(k);
  }
  function remember(k,session,owner,result){
    if(!Array.isArray(result.commands) || result.commands.length>300)throw failure(503,unavailable);
    const seen=new Set(), items=new Map(), commands=[];
    for(const item of result.commands){
      if(typeof item?.id!=="string" || !/^[a-f0-9]{64}$/.test(item.id) || seen.has(item.id) ||
        !["menu","button","shortcut"].includes(item.kind) || typeof item.label!=="string" ||
        !item.label.trim() || item.label.length>320 || /\p{C}/u.test(item.label))throw failure(503,unavailable);
      seen.add(item.id);
      const handle=randomUUID();
      const row={handle,label:item.label.trim(),kind:item.kind};
      items.set(handle,{...row,nativeId:item.id});
      commands.push(row);
    }
    clear(k);
    const timer=setTimeout(()=>clear(k),lifetime).unref();
    catalogs.set(k,{items,owner,session,until:clock()+lifetime,timer});
    return {commands,truncated:result.truncated===true,expiresInMs:lifetime};
  }
  function lookup(k,session,handle,owner){
    const data=catalogs.get(k);
    if(!data || current(k).session!==session || data.session!==session || data.owner!==owner || data.until<=clock())return;
    return data.items.get(handle);
  }
  function preview(project,session,handle,owner){
    const item=lookup(key(project),session,handle,owner);
    return item && {label:item.label,kind:item.kind};
  }
  function key(project) {
    if (typeof project?.id !== "string" || !project.id) throw failure(400,"Choose a project.");
    return project.id + "|mac-control";
  }
  async function call(operation,...args) {
    let result;
    try { result = await run(operation,...args); }
    catch { throw failure(503,unavailable); }
    if (errors.has(result?.error)) throw failure(...errors.get(result.error));
    if (result?.ok !== true) throw failure(503,unavailable);
    return result;
  }
  const current = k => store.get(k) || {id:"",session:""};
  const validTarget = item => validBundle(item?.id) && typeof item.instance === "string" &&
    /^[0-9a-f]{64}$/.test(item.instance);
  async function inspect(saved) {
    const result = await call("list", ...(validTarget(saved) ? [saved.id,saved.instance] : []));
    if (!Array.isArray(result.apps) || typeof result.authorized !== "boolean") throw failure(503,unavailable);
    const apps = new Map();
    for (const app of result.apps) {
      if (!validTarget(app)) continue;
      // Multiple running instances of one bundle are ambiguous by definition.
      if (apps.has(app.id)) { apps.set(app.id,null); continue; }
      const name = typeof app.name === "string" && app.name.replace(/\p{C}+/gu," ").trim().slice(0,120);
      apps.set(app.id, name ? {id:app.id,name,instance:app.instance} : null);
    }
    const active = validTarget(saved) && apps.get(saved.id)?.instance === saved.instance;
    const actions = active ? [...commands].filter(([id])=>id==="focus" ||
      (result.authorized && Array.isArray(result.actions) && result.actions.includes(id)))
      .map(([id,label])=>({id,label})) : [];
    return {apps,actions,authorized:result.authorized,active};
  }
  async function list(project) {
    const k = key(project), saved = current(k);
    const base = {selected:saved.id,session:saved.session};
    try {
      const {apps,actions,authorized,active} = await inspect(saved);
      if (current(k).session !== saved.session) throw failure(409,changed);
      return {...base,authorized,actions,
        apps:[...apps.values()].filter(Boolean).map(({id,name})=>({id,name}))
          .sort((a,b)=>a.name.localeCompare(b.name)),
        ...(saved.id && !active ? {problem:changed} : {})};
    } catch (error) {
      if (error.status !== 503) throw error;
      return {...base,authorized:false,actions:[],apps:[],problem:unavailable};
    }
  }
  async function act(project, body, owner=null, allowed=()=>true) {
    const k = key(project);
    if (pending.has(k)) throw failure(409,"An app action is already in progress. Try again in a moment.");
    pending.add(k);
    try {
      const {action,id,command,session} = body || {};
      const saved = current(k);
      if (session !== undefined && session !== saved.session) throw failure(409,changed);
      if (action === "permissions") {
        await call("permissions");
        return {ok:true};
      }
      if (!validBundle(id)) throw failure(400,"Choose a running Mac app.");
      if (action === "assign") {
        const {apps} = await inspect({});
        const app = apps.get(id);
        if (!app || current(k).session !== saved.session) throw failure(409,changed);
        clear(k);
        store.set(k,{id,instance:app.instance,session:randomUUID()});
        return {ok:true};
      }
      if (!["perform","disconnect","inspect","invoke"].includes(action)) throw failure(400,"Unknown app action.");
      if (id !== saved.id) throw failure(409,changed);
      if (action === "disconnect") {
        // Revocation must work even after quit or a failed helper update.
        clear(k);
        store.set(k,{id:"",session:randomUUID()});
        return {ok:true};
      }
      if(action==="inspect" || action==="invoke"){
        if(!session || !validTarget(saved))throw failure(409,changed);
        const until=catalogs.get(k)?.until;
        const item=action==="invoke" && lookup(k,session,body.handle,owner);
        if(action==="invoke" && !item)throw failure(409,expired);
        // Consume the entire snapshot even on failure. Never retry a click.
        clear(k);
        const state=await inspect(saved);
        if(!state.active || current(k).session!==session || !allowed())throw failure(409,changed);
        if(!state.authorized)throw failure(403,permission);
        if(action==="inspect"){
          const result=await call("inspect",id,saved.instance);
          if(current(k).session!==session || !allowed())throw failure(409,changed);
          return remember(k,session,owner,result);
        }
        if(clock()>=until)throw failure(409,expired);
        await call("invoke",id,saved.instance,item.nativeId);
        return {ok:true};
      }
      if (!commands.has(command)) throw failure(400,"Unknown app command.");
      const state = await inspect(saved);
      if (!state.active || current(k).session !== saved.session || !allowed()) throw failure(409,changed);
      if (!state.authorized && command!=="focus") throw failure(403,permission);
      if (!state.actions.some(a=>a.id===command)) throw failure(...errors.get("unsupported"));
      // The helper repeats both process identity and AX capability checks.
      clear(k);
      await call("perform",id,saved.instance,command);
      return {ok:true};
    } finally { pending.delete(k); }
  }
  // Settings can show a saved assignment without inspecting running processes.
  // Only list() and act() may report the current availability of a command.
  return {list,act,preview,assignment:project=>current(key(project)).id};
}
