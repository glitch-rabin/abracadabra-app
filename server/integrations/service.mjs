import fs from "node:fs";
import path from "node:path";
import {randomBytes,createCipheriv,createDecipheriv,createHash} from "node:crypto";
import {createGoogleOAuth,parseDesktopClient} from "./google-oauth.mjs";
import {googleScopes,googleChoices,normalizeGoogleResource,authorize} from "./google.mjs";
import {accountApis,addressOf,examplesOf,planRequest} from "./agent-accounts.mjs";
import {reportSpec,planReport} from "./report-config.mjs";
import {promptwatchChoices} from "./visibility.mjs";
import * as keychain from "../keychain.mjs";

// Explicit read adapters own their endpoints. No URL, redirect, response body,
// command or user-specified header from a setup form becomes a generic proxy.
const hosts = new Set([
  "oauth2.googleapis.com","analyticsdata.googleapis.com","analyticsadmin.googleapis.com","www.googleapis.com",
  "server.promptwatch.com",
  "sheets.googleapis.com","slides.googleapis.com","api.are.na","api.frame.io","api.topazlabs.com",
  "api.hubapi.com","graph.facebook.com","us.posthog.com","eu.posthog.com","plausible.io",
  "api.figma.com","api.notion.com","api.linear.app","api.github.com","api.airtable.com",
  "app.asana.com","slack.com","api.dropboxapi.com","api.vercel.com","api.elevenlabs.io",
  "api.dev.runwayml.com","api.firecrawl.dev","api.attio.com","api.fal.ai","api.vimeo.com",
]);
const problem = (message,status=400) => Object.assign(new Error(message),{safe:true,status});
const check=(condition,msg="Connection data is invalid.")=>{if(!condition)throw problem(msg)};
const day = 86400000;
const date = stamp => new Date(stamp).toISOString().slice(0,10);
const hash = value => createHash("sha256").update(value).digest("hex");
export function transport(fetcher=fetch) {
  const timeout=AbortSignal.timeout(40000);
  let remaining=25;
  return async (address,{method="GET",headers={},body}={})=>{
    const url=new URL(address);
    check(url.protocol==="https:" && hosts.has(url.hostname) && !url.port && !url.username && !url.password &&
      !url.hash && ["GET","POST"].includes(method) && remaining-->0, "This request is outside the connection’s read scope.");
    const res=await fetcher(url,{method,headers,body,signal:timeout,redirect:"error",credentials:"omit"});
    if (!res.ok) {
      await res.body?.cancel();
      throw Object.assign(new Error("Provider request failed."),{status:res.status});
    }
    let size=0;
    const parts=[];
    for await(const part of res.body) {
      size+=part.length;
      check(size<=4_000_000,"The provider returned too much data. Narrow the report and retry.");
      parts.push(part);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  };
}
export function privateStore(home) {
  const dir=path.join(home,"connections");
  function root() {
    if(!fs.existsSync(dir)) fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const st=fs.lstatSync(dir);
    check(st.isDirectory() && !(st.mode&0o077),"Private storage is unavailable.");
  }
  function file(key) {return path.join(dir,hash(key)+".json")}
  function get(key) {
    if(!fs.existsSync(dir)) return null;
    root();
    try{
      const fd=fs.openSync(file(key),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
      try {
        const st=fs.fstatSync(fd);
        check(st.isFile() && st.nlink===1 && st.size<1_000_000 && !(st.mode&0o077));
        const row=JSON.parse(fs.readFileSync(fd,"utf8"));
        check(row.key===key);
        return row.data;
      } finally { fs.closeSync(fd) }
    } catch(e) {if(e.code==="ENOENT")return null;throw problem("Couldn’t read the saved connection.",500)}
  }
  function set(key,data) {
    root();
    const tmp=file(key)+"."+randomBytes(12).toString("hex");
    const fd=fs.openSync(tmp,"wx",0o600);
    try {
      try {fs.writeFileSync(fd,JSON.stringify({key,data})); fs.fsyncSync(fd)}
      finally {fs.closeSync(fd)}
      fs.renameSync(tmp,file(key));
    } catch(err){try{fs.unlinkSync(tmp)} catch{} throw err}
  }
  return {get,set};
}

// Keychain stores a random key per connection. Provider credentials (including
// long Google JSON keys) are written only as authenticated ciphertext.
async function seal(vault,scope,values) {
  const item="abra.link."+randomBytes(18).toString("hex");
  const key=randomBytes(32),iv=randomBytes(12);
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(scope));
  const blob=Buffer.concat([iv,cipher.update(JSON.stringify(values)),cipher.final(),cipher.getAuthTag()]).toString("base64");
  if(!await vault.writeKey(item,key.toString("hex")))throw problem("Allow access to your Mac Keychain, then connect again.",503);
  return {item,blob};
}
async function unseal(vault,scope,{item,blob}) {
  try {
    check(/^abra\.link\.[0-9a-f]{36}$/.test(item));
    const key=Buffer.from(await vault.readKey(item),"hex");
    const packed=Buffer.from(blob,"base64");
    const decipher=createDecipheriv("aes-256-gcm",key,packed.subarray(0,12));
    decipher.setAuthTag(packed.subarray(-16));
    decipher.setAAD(Buffer.from(scope));
    return JSON.parse(Buffer.concat([decipher.update(packed.subarray(12,-16)),decipher.final()]).toString("utf8"));
  } catch{throw problem("Unlock your Mac Keychain or reconnect this account.",409)}
}
function cleanReport(report,from,to) {
  const str=(s,n)=>{check(typeof s==="string");return s.slice(0,n)};
  const out={label:str(report.label,170),from,to,details:(report.details||[]).slice(0,10)
    .map(({title,detail})=>({title:str(title,200),detail:str(detail,360)}))};
  if(report.metrics) {
    const keys=Object.keys(report.metrics);
    check(keys.length>0 && keys.length<=16);
    check(keys.every(k=>/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(k)&&k!=="date"));
    out.metrics=Object.fromEntries(keys.map(k=>[k,str(report.metrics[k],80)]));
    if(report.currency && /^[A-Z]{3}$/.test(report.currency))out.currency=report.currency;
    if(report.dimension) {
      const {key,label}=report.dimension;
      check(typeof key==="string" && /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(key) && !keys.includes(key));
      check(Array.isArray(report.rows) && report.rows.length<=50);
      out.dimension={key,label:str(label,80)};
      out.rows=report.rows.map(row=>{
        check(keys.every(k=>row[k]===null || Number.isFinite(row[k])));
        check(typeof row[key]==="string" && row[key].length<=3000,"One label exceeds 3,000 characters. Narrow the report.");
        return {[key]:row[key],...Object.fromEntries(keys.map(k=>[k,row[k]]))};
      });
      check(Buffer.byteLength(JSON.stringify(out))<600000,"This report is too large. Choose fewer rows.");
      return out;
    }
    check(Array.isArray(report.days) && report.days.length<=1+(Date.parse(to)-Date.parse(from))/day);
    const dates=new Set();
    out.days=report.days.map(row=>{
      check(/^\d{4}-\d\d-\d\d$/.test(row.date) && row.date>=from && row.date<=to && !dates.has(row.date));
      dates.add(row.date);
      check(keys.every(k=>Number.isFinite(row[k]) && row[k]>=0));
      return {date:row.date,...Object.fromEntries(keys.map(k=>[k,row[k]]))};
    }).sort((a,b)=>a.date.localeCompare(b.date));
  }
  return out;
}
const secret = f=>f.secret||f.type==="password";
// Check what can leave the credential boundary, including dynamically issued
// OAuth credentials and escaped JSON strings. This is deliberately separate
// from the allowlist of requests an agent can make.
function rejectEcho(text, fields, accessToken) {
  const secrets = [fields.token, fields.credentials, fields.grant?.refreshToken,
    fields.grant?.client?.clientSecret, accessToken];
  if(fields.credentials) {
    try { secrets.push(JSON.parse(fields.credentials)?.private_key); } catch { /* invalid JSON is rejected by Google */ }
  }
  for(const value of secrets) {
    if(typeof value!=="string" || !value)continue;
    if(text.includes(JSON.stringify(value).slice(1,-1)) || text.includes(encodeURIComponent(value)))
      throw problem("The answer held the key itself, so it was not passed on.",502);
  }
}
export function createIntegrations({home,providers,vault=keychain,fetcher=fetch,clock=Date.now,googleOpen,env=process.env}) {
  const appKey="desktop|google-client";
  const oauth=createGoogleOAuth({clock,open:googleOpen,requestFactory:()=>transport(fetcher)});
  // Cache the picker for this one in-memory consent only. Session cleanup
  // releases its client object, and with it any unselected property names.
  const properties=new WeakMap();
  // A checked key may be used only for the project that requested it. Until
  // the user confirms the project there is no disk, Keychain or catalog entry.
  const pendingKeys=new Map();
  // Optional display labels come only from discovery for this account.
  // Never store a catalog of unselected monitors on disk.
  const monitorNames=new Map();
  function clearPending(scope,session) {
    const entry=pendingKeys.get(scope);
    if(!entry || (session!==undefined && entry.session!==session))return;
    clearTimeout(entry.timer);
    pendingKeys.delete(scope);
  }
  function checkedKey(scope,session) {
    const current=pendingKeys.get(scope);
    if(!current || current.session!==session || current.expires<=clock())
      throw problem("This key check expired. Choose Change key and check it again.",409);
    return current;
  }
  const workspace=["drive","sheets","slides"];
  const configured=()=>Boolean(env.ABRACADABRA_GOOGLE_CLIENT_ID || get(appKey)?.saved);
  async function desktopClient(source) {
    if(env.ABRACADABRA_GOOGLE_CLIENT_ID) return parseDesktopClient(JSON.stringify({installed:{
      client_id:env.ABRACADABRA_GOOGLE_CLIENT_ID,client_secret:env.ABRACADABRA_GOOGLE_CLIENT_SECRET
    }}));
    if(source===undefined) {
      const prior=get(appKey);
      if(!prior?.saved)throw problem("Set up Google sign-in on this Mac first.",409);
      return unseal(vault,appKey,prior.saved);
    }
    if(busy.has(appKey))throw problem("Google setup is already in progress.",409);
    busy.add(appKey);
    try {
      const client=parseDesktopClient(source);
      const prior=get(appKey);
      const saved=await seal(vault,appKey,client);
      try {set(appKey,{saved})}catch(e){await forget(saved);throw e}
      await forget(prior?.saved);
      return client;
    }finally{busy.delete(appKey)}
  }
  const {get,set}=privateStore(home), busy=new Set();
  function load(project,p) { return get(project+"|api|"+p.id) }
  function list(project) {
    return providers.map(p=>{
      const {read,options,...fields}=p;
      const row=load(project,p);
      // Keys for every agent (agent-accounts.mjs): closed until the person opens this one account.
      const response={...fields,connected:Boolean(row),agentApi:Object.hasOwn(accountApis,p.id),agents:row?.agents===true};
      if(p.id==="promptwatch")response.projectPicker=true;
      if(Object.hasOwn(googleScopes,p.id)){
        response.oauth={configured:configured(),managed:Boolean(env.ABRACADABRA_GOOGLE_CLIENT_ID)};
        if(row)response.authMethod=row.authMethod||"service-account";
      }
      if (row) {
        const spec=reportSpec(p,row.report);
        if(spec)Object.assign(response,{reportSpec:spec,config:row.config});
        Object.assign(response,{bindingId:row.bindingId,values:row.public,label:row.report.label,report:row.awaitingReport ? undefined : row.report,
          syncedAt:row.syncedAt,problem:row.problem||""});
      }
      return response;
    });
  }
  async function forget(saved) {
    if(saved?.item && /^abra\.link\.[0-9a-f]{36}$/.test(saved.item)) await vault.removeKey(saved.item);
  }
  async function act(project,{action,id,values={},bindingId}={}) {
    const provider=providers.find(p=>p.id===id);
    const google=Object.hasOwn(googleScopes,id);
    const login=google && ["oauth-start","oauth-cancel","oauth-check","oauth-connect"].includes(action);
    const picking=id==="promptwatch" && ["promptwatch-check","promptwatch-cancel","promptwatch-connect"].includes(action);
    check(provider && (login || picking || ["connect","refresh","disconnect","report-options","build-report","agent-access"].includes(action)),"Unknown action or tool.");
    if(id==="promptwatch" && action==="connect")throw problem("Check the Promptwatch key and choose a project first.");
    const ticket={project,id,session:values?.session};
    if(login && action!=="oauth-start")check(typeof ticket.session==="string" && ticket.session,"Sign in with Google first.");
    if(action==="oauth-cancel" && login){
      oauth.cancel(ticket);
      return {ok:true};
    }
    const scope=project+"|api|"+id;
    if(picking && action==="promptwatch-cancel"){
      if(typeof ticket.session==="string") clearPending(scope,ticket.session);
      return {ok:true};
    }
    if(busy.has(scope))throw problem("Sync in progress. Wait a moment and try again.",409);
    busy.add(scope);
    try{
      if(picking && action==="promptwatch-check"){
        const token=typeof values?.token==="string" ? values.token.trim() : "";
        const result=await promptwatchChoices({token},transport(fetcher));
        const session=randomBytes(32).toString("hex");
        const lifetime=5*60_000;
        clearPending(scope);
        const timer=setTimeout(()=>clearPending(scope,session),lifetime).unref();
        pendingKeys.set(scope,{token,session,timer,expires:clock()+lifetime,choices:result.choices});
        return {...result,session,expiresInMs:lifetime};
      }
      if(login && action==="oauth-start") {
        const client=await desktopClient(values?.client);
        return await oauth.begin({project,id,client,scope:googleScopes[id]});
      }
      if(login && action==="oauth-check"){
        const grant=oauth.poll(ticket);
        if(grant.state==="waiting")return {state:"waiting"};
        if(!properties.has(grant.client)){
          const choices=await googleChoices(id,grant.accessToken,transport(fetcher));
          oauth.poll(ticket);
          properties.set(grant.client,choices);
        }
        return {state:"ready",choices:properties.get(grant.client)};
      }
      const prior=get(scope);
      // A stale sheet or report must never act on a replacement account.
      // Older clients omit the guard. A new connection explicitly expects null.
      const current=prior ? prior.bindingId ?? "legacy" : null;
      if((action==="agent-access" || bindingId!==undefined) && bindingId!==current)
        throw problem("This connection changed. Reopen it to check the current account before trying again.",409);
      // The switch belongs to the account that is saved now. Only a plain yes opens it to agents.
      if(action==="agent-access") {
        if(!prior)throw problem("Connect this account first.",409);
        check(Object.hasOwn(accountApis,id),"Agents cannot read through this connection.");
        const agents=values?.on===true;
        set(scope,{...prior,agents,agentGrant:agents ? randomBytes(16).toString("hex") : null});
        return {ok:true};
      }
      if(action==="disconnect") {
        if(id==="promptwatch")clearPending(scope);
        monitorNames.delete(scope);
        if(google)oauth.cancel({project,id});
        set(scope,null);
        await forget(prior?.saved);
        return {ok:true};
      }
      const building=action==="build-report", isRefresh=action==="refresh" || building;
      const spec=reportSpec(provider,prior?.report);
      if((isRefresh || action==="report-options")&&!prior)throw problem("Connect this account first.",409);
      if(action==="report-options"){
        check(spec?.filters && typeof provider.options==="function","This source has no filters.");
        const fields=await unseal(vault,scope,prior.saved);
        const options=await provider.options(fields,{request:transport(fetcher)});
        if(options.monitors)monitorNames.set(scope,new Map(options.monitors.map(m=>[m.id,m.label])));
        return options;
      }
      if(building)check(spec && values?.config,"Choose a report for this connection.");
      if(action==="refresh" && prior.awaitingReport)throw problem("Choose a report to build first.",409);
      // Verified project and OAuth property choices can stand alone. On
      // replacement keep a working account until its existing query succeeds.
      const defer=!prior?.report?.metrics && (picking || (login && spec && values?.deferReport===true));
      const now=clock();
      const plan=spec && !defer ? planReport(spec,building ? values.config : prior?.config,now) : null;
      const {from,to,config}=plan || {from:date(now-28*day),to:date(now-day)};
      let report,fields,accessToken,verifiedLabel;
      try {
        if(isRefresh){
          fields=prior.saved ? await unseal(vault,scope,prior.saved) : {...prior.public};
          if(google && fields.grant)accessToken=await oauth.refresh({...fields.grant,scope:googleScopes[id]});
        }else if(picking){
          const entry=checkedKey(scope,ticket.session);
          const selected=entry.choices.find(row=>row.value===values?.projectId);
          check(selected,"Choose one of the projects available to this key.");
          verifiedLabel=selected.label;
          fields={token:entry.token,projectId:selected.value,projectLabel:selected.label};
        }else if(login){
          const grant=oauth.poll(ticket);
          check(grant.state==="ready","Finish signing in with Google first.");
          const key=provider.fields[0].id;
          if(!workspace.includes(id)){
            const selected=properties.get(grant.client)?.find(row=>row.value===values[key]);
            check(selected,"Select a property from your Google account.");
            verifiedLabel=selected.label || selected.value;
          }
          fields={[key]:values[key],grant:{client:grant.client,refreshToken:grant.refreshToken}};
          accessToken=grant.accessToken;
        }else {
          check(values && typeof values==="object" && !Array.isArray(values));
          fields=Object.fromEntries(provider.fields.map(field=>{
            const raw=values[field.id]??"";
            check(typeof raw==="string" && raw.length<32000 && (raw.trim()||field.optional),"Check "+field.label+".");
            return [field.id,raw.trim()];
          }));
        }
        if(google && workspace.includes(id)){
          const key=provider.fields[0].id;
          fields[key]=normalizeGoogleResource(id,fields[key]);
        }
        if(defer) {
          check(typeof verifiedLabel==="string" && verifiedLabel.trim(),"Verify this connection first.");
          report={label:verifiedLabel.slice(0,170)};
        } else {
          report=cleanReport(await provider.read(fields,{request:transport(fetcher),from,to,accessToken,config}),from,to);
          if(id==="promptwatch" && fields.projectLabel)report.label=fields.projectLabel;
          if(plan){
            report.title=plan.dataset.title;
            if(plan.dataset.scores)report.scores=plan.dataset.scores;
            if(config.monitor){
              const known=isRefresh && monitorNames.get(scope)?.get(config.monitor);
              const previous=isRefresh && config.monitor===prior?.config?.monitor && prior.report.monitorName;
              report.monitorName=known || previous || "Monitor "+config.monitor.slice(0,8);
            }
            report.filterLabel=[report.monitorName,config.model,config.limit && "Limit "+config.limit].filter(Boolean).join(" · ");
            if(fields.token)check(!JSON.stringify(report).includes(fields.token),"The report contains sensitive data.");
            check(!!report.dimension===(plan.dataset.kind==="list"),"The provider returned a different report type.");
          }
        }
        rejectEcho(JSON.stringify(report),fields,accessToken);
        if(picking)checkedKey(scope,ticket.session);
        if(login)oauth.poll(ticket);
      } catch(err) {
        const text=err?.safe===true?err.message:"Couldn’t read from "+provider.name+". Check access and try again.";
        // A failed experiment must not mark a different saved report as stale.
        if(isRefresh && (!building || prior.awaitingReport || JSON.stringify(prior.config)===JSON.stringify(config)))
          set(scope,{...prior,problem:text});
        throw problem(text,err?.safe?err.status||400:502);
      }
      const hasToken=(google && fields.grant) || provider.fields.some(f=>secret(f) && fields[f.id]);
      const saved=isRefresh?prior.saved:hasToken?await seal(vault,scope,fields):null;
      const shown=Object.fromEntries(provider.fields.filter(f=>!secret(f)).map(f=>[f.id,fields[f.id]]));
      try{
        if(picking)checkedKey(scope,ticket.session);
        if(login)oauth.poll(ticket);
        set(scope,{bindingId:isRefresh ? prior.bindingId : randomBytes(16).toString("hex"),saved,public:shown,report,syncedAt:defer?null:new Date(clock()).toISOString(),
          ...(defer ? {awaitingReport:true} : config ? {config} : {}),
          // A refresh reads the same account, so it stays open to agents. A new account starts closed.
          ...(isRefresh && prior.agents===true ? {agents:true,agentGrant:prior.agentGrant} : {}),
          ...(google?{authMethod:fields.grant?"oauth":"service-account"}:{})});
      }
      catch(err){if(!isRefresh)await forget(saved);throw err}
      if(google && !isRefresh)oauth.cancel({project,id});
      if(id==="promptwatch" && !isRefresh)clearPending(scope);
      if(!isRefresh){monitorNames.delete(scope);await forget(prior?.saved);}
      return {ok:true};
    }catch(err){if(err?.safe)throw err;throw problem("Couldn’t update local connection storage.",500)}
    finally{busy.delete(scope)}
  }
  /** A closed account reveals only its provider and the switch state. */
  function agentAccounts(project) {
    return providers.filter(p=>Object.hasOwn(accountApis,p.id)).map(p=>{
      const row=load(project,p);
      if(!row)return null;
      const base={id:p.id,name:p.name,open:row.agents===true};
      if(!base.open)return base;
      const fields=row.public||{};
      return {...base,account:row.report?.label||"",address:addressOf(p.id,fields),
        docs:accountApis[p.id].docs||p.docs||"",examples:[{path:"/report"},{path:"/refresh"},...examplesOf(p.id,fields)]};
    }).filter(Boolean);
  }
  /** Read a saved report, call the existing read adapter, or use a scoped query. Never persist an agent result. */
  async function agentRead(project,{connection,path:asked,query,body}={},allowed=()=>true) {
    const provider=providers.find(p=>p.id===connection);
    if(!provider || !Object.hasOwn(accountApis,provider.id))
      throw problem("There is no such connection. Call connections_list to see this project’s.",404);
    const scope=project+"|api|"+provider.id;
    const row=get(scope);
    if(!row)throw problem(provider.name+" is not connected in this project. The person can connect it in Connections.",404);
    if(row.agents!==true)throw problem(provider.name+" is connected, but closed to agents. Ask the person to switch on “Agents can read through this account” for "+provider.name+" in Connections.",403);

    // An off/on cycle issues a new grant even if the account hasn't changed.
    // Don't hold the sync lock: a user must be able to revoke a read in flight.
    function guard() {
      const now=get(scope);
      if(!allowed() || now?.agents!==true || now.bindingId!==row.bindingId || now.agentGrant!==row.agentGrant)
        throw problem("Access changed while reading this connection. Check Connections and try again.",403);
    }
    const result=(data,method,address,fields={},accessToken)=>{
      guard();
      const text=JSON.stringify(data)??"null";
      if(/"(?:access_token|refresh_token|client_secret|private_key|api_key|authorization)"\s*:/i.test(text))
        throw problem("The answer contained credential fields, so it was not passed on.",502);
      rejectEcho(text,fields,accessToken);
      rejectEcho(address,fields,accessToken);
      const cut=text.length>60_000;
      return {connection:provider.id,name:provider.name,method,address,cut,size:text.length,
        ...(cut ? {text:text.slice(0,60_000)} : {data})};
    };
    guard();
    if(asked==="/report" || asked==="/refresh") {
      check(body==null && (query==null || (typeof query==="object" && !Array.isArray(query) && !Object.keys(query).length)),
        "Use this report path without a query or body.");
      if(asked==="/report"){
        if(row.awaitingReport || !row.report)throw problem("No saved report yet. Choose Build report in Growth or ask for /refresh.",409);
        return result(row.report,"GET",asked);
      }
    }
    const fields=row.saved ? await unseal(vault,scope,row.saved) : {...row.public};
    guard();
    const send=transport(fetcher);
    const request=async(...args)=>{
      guard();
      const response=await send(...args);
      guard();
      return response;
    };
    const google=Object.hasOwn(googleScopes,provider.id);
    let plan;
    if(asked!=="/refresh"){
      // Validate scope before requesting any access token. No placeholder goes over the wire.
      plan=planRequest(provider.id,fields,{path:asked,query,body},google?{Authorization:"Bearer pending"}:undefined);
    }
    let accessToken;
    try {
      if(google) {
        const googleScope=googleScopes[provider.id];
        const refreshed=fields.grant ? await oauth.refresh({...fields.grant,scope:googleScope}) : undefined;
        guard();
        const headers=await authorize(fields.credentials,googleScope,request,refreshed);
        accessToken=headers.Authorization.slice("Bearer ".length);
        if(plan)plan=planRequest(provider.id,fields,{path:asked,query,body},headers);
      }
      if(asked==="/refresh"){
        const now=clock(), spec=reportSpec(provider,row.report);
        const reportPlan=spec ? planReport(spec,row.config,now) : null;
        const {from,to,config}=reportPlan || {from:date(now-28*day),to:date(now-day)};
        guard();
        const data=cleanReport(await provider.read(fields,{request,from,to,config,accessToken}),from,to);
        if(provider.id==="promptwatch" && fields.projectLabel)data.label=fields.projectLabel;
        if(reportPlan)data.title=reportPlan.dataset.title;
        return result(data,"GET",asked,fields,accessToken);
      }
      const data=await request(plan.url,{method:plan.method,headers:plan.headers,body:plan.body});
      return result(data,plan.method,plan.url,fields,accessToken);
    } catch(err) {
      // Some adapters wrap transport errors in a provider-specific message.
      guard();
      if(err?.safe)throw err;
      throw problem(provider.name+(err?.status ? " refused this request ("+err.status+")." : " gave no answer that can be read.")+" Check the path, and what this key may read.",502);
    }
  }
  return {list,act,agentAccounts,agentRead};
}
