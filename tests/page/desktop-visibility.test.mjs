import test from "node:test";
import assert from "node:assert/strict";
import {startServer} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";

test("Visibility opens real setup paths for both agent access and direct reports without authorizing either",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function check(){
    const wait=async(selector,label)=>{
      window.step=label||selector;
      for(;;){
        const match=[...document.querySelectorAll(selector)].find(n=>!n.disabled && n.getClientRects().length && (!label||n.textContent.trim()===label));
        if(match)return match;
        await new Promise(r=>setTimeout(r,30));
      }
    };
    (await wait(".gr-nav","Visibility")).click();
    (await wait('[data-source="promptwatch"] .gx-btn')).click();
    (await wait('[aria-label="Connect API key"]')).click();
    await wait('.ct-form input[name="token"][type="password"]');
    (await wait('.ct-detail button','Cancel')).click();
    for(const id of ["promptwatch","profound","searchable"]){
      (await wait('.ct-row[data-id="'+id+'"]')).click();
      if(id==="promptwatch")(await wait('[aria-label="Use via agent"]')).click();
      (await wait('.ct-detail button','Set up in Codex')).click();
      (window.endpoints??=[]).push((await wait(".ct-detail code")).textContent);
      (await wait('.ct-detail button','Cancel')).click();
      (await wait('.ct-close')).click();
    }
    window.step="done";
  }
  const view=await watchPage(s.base+"/?tab=growth",{dir:s.dir,open:4100,first:"void ("+check+")()",
    read:"({step:window.step,endpoints:window.endpoints,ready:!document.querySelector('#app').inert&&!document.querySelector('#launch')})"});
  assert.deepEqual(view,{step:"done",ready:true,endpoints:[
    "https://server.promptwatch.com/mcp","https://mcp.tryprofound.com/mcp","https://app.searchable.com/api/mcp-server/mcp"]});
});

test("Startup offers recovery when workspace data fails to load",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  // Serve the staged page through a temporary local fixture. The first script
  // in watchPage runs after navigation, which is too late to fail /api/state.
  const {createServer}=await import("node:http");
  const edge=createServer(async(req,res)=>{
    if(req.url==="/api/state"){res.writeHead(502,{"Content-Type":"application/json"});res.end('{"error":"private"}');return}
    const response=await fetch(s.base+req.url);
    res.writeHead(response.status,{"Content-Type":response.headers.get("content-type")||"text/plain"});
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise(resolve=>edge.listen(0,"127.0.0.1",resolve));
  t.after(()=>{edge.close();edge.closeAllConnections()});
  const view=await watchPage("http://127.0.0.1:"+edge.address().port,{dir:s.dir,open:1300,
    read:`({retry:document.querySelector('#launch button:not([hidden])')?.innerText,
      blocked:document.querySelector('#app').inert,private:document.querySelector('#launch')?.textContent.includes('private')})`});
  assert.deepEqual(view,{retry:"Try again",blocked:true,private:false});
});

test("Promptwatch verifies the selected project and opens Growth without running a report during setup",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function exercise(){
    async function wait(selector,label){
      window.step=label||selector;
      for(;;){
        const found=[...document.querySelectorAll(selector)].find(n=>!n.disabled && n.getClientRects().length && (!label||n.textContent.trim()===label));
        if(found)return found;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
    }
    const call=window.fetch;
    let saved=false;
    const link={id:"promptwatch",name:"Promptwatch",label:"Second",reportSpec:{
      datasets:[{id:"visibility",title:"Visibility",kind:"series"}],maxDays:92}};
    window.calls=[];
    window.fetch=async (url,options)=>{
      if(saved && String(url).includes("/api/growth-data/")){
        const growth=await (await call(url,options)).json();
        return Response.json({...growth,pending:[link]});
      }
      if(!String(url).includes("/api/integrations/"))return call(url,options);
      if(!options?.body){
        const listing=await (await call(url,options)).json();
        if(saved)Object.assign(listing.providers.find(p=>p.id==="promptwatch"),link,{connected:true,syncedAt:null});
        return Response.json(listing);
      }
      const {id,action,values={}}=JSON.parse(options.body);
      window.calls.push([id,action,values.projectId||"",!!values.token,values.session==="fake-session"]);
      if(action==="promptwatch-check"){
        await new Promise(resolve=>setTimeout(resolve,90));
        if(values.token!=="fixture-good")return Response.json({error:"Promptwatch rejected this key."},{status:400});
        return Response.json({session:"fake-session",expiresInMs:300000,keyType:"organization",choices:[{value:"one",label:"First"},{value:"two",label:"Second"}]});
      }
      if(action==="promptwatch-connect")saved=values.projectId==="two";
      return Response.json({ok:true});
    };
    (await wait('.ct-row[data-id="promptwatch"]')).click();
    (await wait('[aria-label="Connect API key"]')).click();
    const input=await wait('.ct-form input[name="token"]');
    const submit=await wait('.ct-detail button',"Check key");
    input.value="fixture-invalid";
    submit.click();
    window.progress=submit.disabled && !input.value && !!document.querySelector('.ct-detail[aria-busy="true"] .ct-error:not([hidden])');
    await wait(".ct-detail .ct-error","Promptwatch rejected this key.");
    input.value="fixture-good";
    submit.click();
    const picker=await wait('.ct-detail select[name="projectId"]');
    (await wait('.ct-detail button',"Connect")).click();
    await wait(".ct-detail .ct-error","Choose the Promptwatch project to connect.");
    picker.value="two";
    (await wait('.ct-detail button',"Connect")).click();
    await wait(".ct-detail .ct-account","Second");
    await wait(".ct-detail .ct-ready","Connected");
    await wait(".ct-detail .ct-status .ct-note","No report yet");
    window.premature=/Refresh|Sync now|Last sync|28 days/i.test(document.querySelector(".ct-detail").textContent);
    window.exposed=/fixture-good|fixture-invalid|fake-session/.test(document.body.outerHTML+JSON.stringify(localStorage)+JSON.stringify(sessionStorage));
    (await wait(".ct-detail button","Build report")).click();
    await wait(".rb-form");
    window.step="done";
  }
  const view=await watchPage(s.base+"/?settings=connections",{dir:s.dir,open:4200,first:"void ("+exercise+")()",
    read:"({step:window.step,calls:window.calls,progress:window.progress,exposed:window.exposed,premature:window.premature})"});
  assert.deepEqual(view,{step:"done",calls:[
    ["promptwatch","promptwatch-check","",true,false],["promptwatch","promptwatch-check","",true,false],
    ["promptwatch","promptwatch-connect","two",false,true]],progress:true,exposed:false,premature:false});
});

test("Promptwatch keeps the saved report visible after refresh failure and removes expired key checks",async t=>{
  needsTheTool();
  const s=await startServer();
  t.after(()=>s.stop());
  async function exercise(){
    async function wait(selector,label){
      window.step=label||selector;
      for(;;){
        const node=[...document.querySelectorAll(selector)].find(el=>!el.disabled && el.getClientRects().length && (!label||el.textContent.trim()===label));
        if(node)return node;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
    }
    const call=window.fetch;
    let checks=0;
    window.fetch=async(url,options)=>{
      if(!String(url).includes("/api/integrations/"))return call(url,options);
      if(!options?.body){
        const listing=await (await call(url,options)).json();
        Object.assign(listing.providers.find(p=>p.id==="promptwatch"),{connected:true,label:"Old project",
          syncedAt:"2026-12-14T04:00:00Z",problem:"Try again later.",report:{metrics:{visibility:"Score"}}});
        return Response.json(listing);
      }
      const {action}=JSON.parse(options.body);
      if(action==="promptwatch-check")return Response.json({session:"fake-session",expiresInMs:++checks===1?450:300000,
        keyType:"project",choices:[{value:"",label:"New project"}]});
      if(action==="promptwatch-connect")return Response.json({error:"This key check expired."},{status:409});
      return Response.json({ok:true});
    };
    (await wait(".gr-nav","Visibility")).click();
    (await wait('[data-source="promptwatch"] .gx-btn')).click();
    await wait(".ct-detail .ct-ready","Connected");
    await wait(".ct-detail .ct-warning","Refresh failed · Try again later.");
    await wait(".ct-detail button","Open in Growth");
    (await wait(".ct-detail button","Edit connection")).click();
    for(let i=0;i<2;i++){
      (await wait('.ct-detail input[name="token"]')).value="fixture-only";
      (await wait(".ct-detail button","Check key")).click();
      await wait(".ct-detail .ct-ready","Project key verified");
      if(i===1){
        window.note=document.querySelector(".ct-detail").textContent.includes("current report before replacing");
        (await wait(".ct-detail button","Connect")).click();
      }
      await wait(".ct-detail .ct-error","The key check expired. Enter your key again to continue.");
    }
    window.stale=!!document.querySelector(".ct-detail .ct-ready");
    (await wait(".ct-detail button","Cancel")).click();
    await wait(".ct-detail .ct-account","Old project");
    window.step="done";
  }
  const view=await watchPage(s.base+"/?tab=growth",{dir:s.dir,open:3900,first:"void ("+exercise+")()",
    read:"({step:window.step,note:window.note,stale:window.stale})"});
  assert.deepEqual(view,{step:"done",note:true,stale:false});
});
