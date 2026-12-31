import test from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

test("Google sign-in waits in the project, cancels cleanly and connects only the selected Search Console property", async t => {
  needsTheTool();
  const s = await startServer({ env: {
    ABRACADABRA_GOOGLE_CLIENT_ID: "1234-fixture.apps.googleusercontent.com",
    ABRACADABRA_GOOGLE_CLIENT_SECRET: "fixture-private-client",
  } });
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", { name: "Launch campaign" })).body;

  async function exercise() {
    const wait = async (selector, label) => {
      window.step = label || selector;
      for (;;) {
        const found = [...document.querySelectorAll(selector)].find(node =>
          !node.disabled && node.getClientRects().length && (!label || node.textContent.trim() === label));
        if (found) return found;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const original = window.fetch;
    const choices = [
      { value: "sc-domain:first.example", label: "First site" },
      { value: "https://second.example/shop/", label: "Second site" },
    ];
    let starts = 0, checks = 0, saved = "";
    window.posts = [];
    window.leaked = false;
    const inspect = () => {
      const text = document.querySelector(".ct-detail").outerHTML + JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
      window.leaked ||= /fixture-private|ticket-[12]|1234-fixture/.test(text);
    };
    // All OAuth operations stay in this fixture. Pass through the local
    // server's actual catalogue and reflect only a successful selection.
    window.fetch = async (url, options) => {
      if (!String(url).includes("/api/integrations/")) return original(url, options);
      if (!options?.body) {
        const result = await original(url, options);
        if (!saved) return result;
        const data = await result.json();
        const row = data.providers.find(tool => tool.id === "search-console");
        Object.assign(row, { connected: true, authMethod: "oauth", values: { siteUrl: saved }, label: saved });
        return Response.json(data);
      }
      const body = JSON.parse(options.body);
      window.posts.push({ url, ...body });
      if (body.action === "oauth-start") return Response.json({ session: "ticket-" + ++starts });
      if (body.action === "oauth-check") return Response.json(++checks === 1 ? { state: "waiting" } :
        { state: "ready", choices, ignored: "fixture-private-unexpected-field" });
      if (body.action === "oauth-connect") saved = body.values.siteUrl;
      return Response.json({ ok: true });
    };
    const start = async () => {
      (await wait('.ct-row[data-id="search-console"]')).click();
      (await wait(".ct-google", "Sign in with Google")).click();
      await wait('.ct-detail [role="status"]', "Finish signing in to Google in your browser. This window will update automatically.");
      inspect();
    };
    await start();
    (await wait(".ct-detail button", "Cancel")).click();
    await new Promise(resolve => setTimeout(resolve, 100));
    await start();
    const picker = await wait('.ct-detail select[name="siteUrl"]');
    window.picker = { initial: picker.value, labels: [...picker.options].slice(1).map(option => option.textContent) };
    (await wait(".ct-detail button", "Connect")).click();
    await wait(".ct-detail .ct-error","Choose a property to connect.");
    inspect();
    picker.selectedIndex = 2;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    (await wait(".ct-detail button", "Connect")).click();
    window.account = (await wait(".ct-detail .ct-account")).textContent;
    await wait(".ct-detail .ct-note", "Google account · Read only");
    inspect();
    window.step = "done";
  }

  const result = await watchPage(s.base + "/?tab=studio&settings=connections&project=" + project.id, {
    dir: s.dir, open: 5200, first: "void (" + exercise + ")()",
    read: "({step:window.step, picker:window.picker, account:window.account, leaked:window.leaked, posts:window.posts})",
  });
  const siteUrl = "https://second.example/shop/";
  const post = (action, values) => ({ url: "/api/integrations/" + project.id, id: "search-console", action, values });
  assert.deepEqual(result, {
    step: "done", picker: { initial: "", labels: ["First site", "Second site"] }, account: siteUrl, leaked: false,
    posts: [
      post("oauth-start", {}),
      post("oauth-cancel", { session: "ticket-1" }),
      post("oauth-start", {}),
      post("oauth-check", { session: "ticket-2" }),
      post("oauth-check", { session: "ticket-2" }),
      { ...post("oauth-connect", { session: "ticket-2", siteUrl, deferReport:true }), bindingId:null },
    ],
  });
});

test("Restart Google sign-in cancels the old ticket and ignores a late result", async t=>{
  needsTheTool();
  const s=await startServer({env:{ABRACADABRA_GOOGLE_CLIENT_ID:"1234-fixture.apps.googleusercontent.com"}});
  t.after(()=>s.stop());
  async function exercise(){
    async function wait(selector,label){
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(n=>!label||n.textContent.trim()===label);
        if(node)return node;
        await new Promise(r=>setTimeout(r,25));
      }
    }
    const get=window.fetch;
    let starts=0,release;
    const pending=new Promise(resolve=>{ release=resolve; });
    let checked;
    const checking=new Promise(resolve=>{ checked=resolve; });
    window.events=[];
    window.fetch=async(url,options)=>{
      if(!String(url).includes("/api/integrations/")||!options?.body)return get(url,options);
      const {action,values}=JSON.parse(options.body);
      window.events.push([action,values.session||""]);
      if(action==="oauth-start")return Response.json({session:"ticket-"+ ++starts});
      if(action==="oauth-check"){
        if(values.session==="ticket-1"){
          checked();
          await pending;
          return Response.json({error:"Stale result"},{status:409});
        }
        return Response.json({state:"ready",choices:[]});
      }
      return Response.json({ok:true});
    };
    (await wait('.ct-row[data-id="sheets"]')).click();
    (await wait(".ct-google","Sign in with Google")).click();
    await checking;
    (await wait(".ct-detail button","Restart sign-in")).click();
    await wait(".ct-detail button","Restart sign-in");
    release();
    const resource=await wait('.ct-form input[name="spreadsheetId"]');
    resource.value="   ";
    (await wait(".ct-detail button","Connect")).click();
    await wait(".ct-detail .ct-error","Paste a link or ID to connect.");
    (await wait(".ct-detail button","Cancel")).click();
    window.done=true;
  }
  const result=await watchPage(s.base+"/?settings=connections",{dir:s.dir,open:3700,first:"void ("+exercise+")()",
    read:"({done:window.done,events:window.events})"});
  assert.deepEqual(result,{done:true,events:[
    ["oauth-start",""],["oauth-check","ticket-1"],["oauth-cancel","ticket-1"],
    ["oauth-start",""],["oauth-check","ticket-2"],["oauth-cancel","ticket-2"],
  ]});
});

test("A browser launch failure after client import offers a retry without a second file",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function exercise(){
    async function wait(selector,label){
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(n=>!label||n.textContent.trim()===label);
        if(node)return node;
        await new Promise(r=>setTimeout(r,30));
      }
    }
    const get=window.fetch;
    let configured=false;
    window.requests=0;
    const installed={client_id:"1234-fixture.apps.googleusercontent.com"};
    window.fetch=async(url,options)=>{
      if(!String(url).includes("/api/integrations/"))return get(url,options);
      if(options?.body){
        const request=JSON.parse(options.body);
        window.requests++;
        if(request.action==="oauth-start" && request.values.client===JSON.stringify({installed}))configured=true;
        return Response.json({error:"Browser unavailable"},{status:503});
      }
      const list=await (await get(url)).json();
      for(const provider of list.providers)if(provider.oauth)provider.oauth.configured=configured;
      return Response.json(list);
    };
    (await wait('.ct-row[data-id="search-console"]')).click();
    await wait(".ct-detail .ct-note","This Mac has no Google OAuth client. Set one up in Google Cloud once, or use a service account below.");
    (await wait(".ct-google","Set up Google sign-in")).click();
    const input=await wait('.ct-detail input[type="file"]');
    const files=[new File([""],"empty.json")];
    Object.defineProperty(input,"files",{value:files});
    input.dispatchEvent(new Event("change"));
    await wait(".ct-detail .ct-error","That file is empty. Choose the Desktop app client JSON from Google Cloud.");
    files[0]=new File([JSON.stringify({type:"service_account", private_key:"fixture-never-upload"})],"service.json");
    input.dispatchEvent(new Event("change"));
    await wait(".ct-detail .ct-error button","Use a service account");
    files[0]=new File([JSON.stringify({web:installed})],"web.json");
    input.dispatchEvent(new Event("change"));
    await wait(".ct-detail .ct-error","Choose a Desktop app client JSON file from Google Cloud.");
    files[0]=new File([JSON.stringify({installed:{...installed, extra:"fixture-ignored"}})],"desktop.json");
    input.dispatchEvent(new Event("change"));
    await wait(".ct-google","Sign in with Google");
    window.done=document.querySelector(".ct-detail .ct-error").textContent;
  }
  const result=await watchPage(s.base+"/?settings=connections",{dir:s.dir,open:2600,first:"void ("+exercise+")()",read:"({done:window.done, requests:window.requests})"});
  assert.deepEqual(result,{done:"Browser unavailable",requests:1});
});

test("GA4 retries discovery without new consent, searches by ID and requires an explicit replacement on a different account", async t => {
  needsTheTool();
  const s = await startServer({ env: { ABRACADABRA_GOOGLE_CLIENT_ID:"1234-fixture.apps.googleusercontent.com" } });
  t.after(() => s.stop());
  async function exercise() {
    const result = window.result = { actions: [] };
    async function wait(selector, label) {
      result.step = label || selector;
      for (;;) {
        const node = [...document.querySelectorAll(selector)].find(n => !n.disabled && n.getClientRects().length && (!label || n.textContent.trim()===label));
        if (node) return node;
        await new Promise(resolve => setTimeout(resolve,25));
      }
    }
    const click = async label => (await wait(".ct-detail button",label)).click();
    const original = window.fetch;
    const choices = Array.from({length: 12}, (_,i) => ({value: String(100+i), label:"Launch / Site "+i}));
    let starts = 0, checks = 0, saved;
    window.fetch = async (url, options) => {
      if (!String(url).includes("/api/integrations/")) return original(url, options);
      if (!options?.body) {
        const list = await (await original(url, options)).json();
        if (saved) Object.assign(list.providers.find(tool=>tool.id==="analytics"), {
          connected:true, authMethod:"oauth", values:{propertyId:saved}, label:"Saved "+saved,
        });
        return Response.json(list);
      }
      const {action, values} = JSON.parse(options.body);
      result.actions.push([action,values.session||""]);
      if (action==="oauth-start") return Response.json({session:"grant-"+ ++starts, expiresInMs:300000});
      if (action==="oauth-check") {
        if (++checks===1) return Response.json({error:"Property lookup failed"},{status:503});
        return Response.json({state:"ready",choices: starts===1 ? choices : [choices[0]]});
      }
      if (action==="oauth-connect") {
        saved = values.propertyId;
        result.choice = values;
      }
      return Response.json({ok:true});
    };
    (await wait('.ct-row[data-id="analytics"]')).click();
    await click("Sign in with Google");
    await wait(".ct-error","Property lookup failed");
    await click("Try again");
    const filter = await wait('.ct-form input[type="search"]');
    const picker = await wait('.ct-form select[name="propertyId"]');
    const search = term => {filter.value=term;filter.dispatchEvent(new Event("input"));};
    search("sItE 10");
    result.byName = [...picker.options].map(o=>o.value);
    picker.value = "110";
    search("nobody");
    result.empty = [picker.value, picker.disabled, document.querySelector(".ct-form [type=submit]").disabled];
    search("111");
    result.byID = [...picker.options].map(o=>o.value);
    picker.value = "111";
    picker.dispatchEvent(new Event("change"));
    await click("Connect");
    await wait(".ct-account","Saved 111");
    await click("Edit connection");
    await click("Sign in with Google");
    const next = await wait('.ct-form select[name="propertyId"]');
    result.replacement = [next.value, next.options.length, !!document.querySelector(".ct-form .ct-warning")];
    await click("Connect");
    await wait(".ct-error","Choose a property to connect.");
    await click("Cancel");
    await wait(".ct-account","Saved 111");
    result.step = "done";
  }
  const result = await watchPage(s.base + "/?settings=connections",{
    dir:s.dir, open:5200, first:"void ("+exercise+")()", read:"window.result",
  });
  assert.deepEqual(result,{
    step:"done", byName:["","110"], empty:["",true,true], byID:["","111"], replacement:["",2,true],
    choice:{session:"grant-1",propertyId:"111",deferReport:true},
    actions:[["oauth-start",""],["oauth-check","grant-1"],["oauth-check","grant-1"],["oauth-connect","grant-1"],
      ["oauth-start",""],["oauth-check","grant-2"],["oauth-cancel","grant-2"]],
  });
});

test("An expired Google choice offers a fresh sign-in, and a late browser launch can't replace another dialog", async t => {
  needsTheTool();
  const s = await startServer({ env: { ABRACADABRA_GOOGLE_CLIENT_ID:"1234-fixture.apps.googleusercontent.com" } });
  t.after(() => s.stop());
  async function exercise() {
    const result = window.result = { actions: [] };
    async function wait(selector, label) {
      result.step = label || selector;
      for (;;) {
        const node = [...document.querySelectorAll(selector)].find(n=>!n.disabled && n.getClientRects().length && (!label || n.textContent.trim()===label));
        if (node) return node;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
    }
    let resume, starts=0;
    const blocked = new Promise(resolve=>{resume=resolve;});
    const original=window.fetch;
    window.fetch=async (url, options)=>{
      if(!String(url).includes("/api/integrations/") || !options?.body) return original(url,options);
      const {action, values}=JSON.parse(options.body);
      result.actions.push([action,values.session||""]);
      if(action==="oauth-start") {
        if(++starts===2)await blocked;
        return Response.json({session:"test-"+starts,expiresInMs:1500});
      }
      return Response.json({state:"ready",choices:[{value:"155",label:"Test property"}]});
    };
    (await wait('.ct-row[data-id="analytics"]')).click();
    (await wait(".ct-google","Sign in with Google")).click();
    result.initial=(await wait('.ct-form select[name="propertyId"]')).value;
    await wait(".ct-detail .ct-error","Google sign-in expired. Sign in again to finish connecting.");
    (await wait(".ct-google","Sign in with Google")).click();
    (await wait(".ct-detail .ct-close")).click();
    (await wait('.ct-row[data-id="sheets"]')).click();
    await wait(".ct-google","Sign in with Google");
    resume();
    await new Promise(resolve=>setTimeout(resolve,230));
    result.title=document.querySelector("#ct-title").textContent;
    result.step="done";
  }
  const result = await watchPage(s.base + "/?settings=connections",{
    dir:s.dir,open:3900,first:"void ("+exercise+")()",read:"window.result",
  });
  assert.deepEqual(result,{
    step:"done",initial:"155",title:"Google Sheets",
    actions:[["oauth-start",""],["oauth-check","test-1"],["oauth-cancel","test-1"],["oauth-start",""],["oauth-cancel","test-2"]],
  });
});
