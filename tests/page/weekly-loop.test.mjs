import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startServer } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { needsTheTool, watchPage, NO_CLASSIC } from "./window.mjs";

async function check(s, address, run) {
  async function exercise(fn) {
    async function wait(selector, match = () => true) {
      window.step=selector;
      for (;;) {
        const node=[...document.querySelectorAll(selector)].find(n=>!n.disabled && n.getClientRects().length && match(n));
        if (node) return node;
        await new Promise(resolve=>setTimeout(resolve,35));
      }
    }
    try {
      await fn(wait);
      window.step="finished";
    } catch(err) {window.step+=" / "+String(err)}
  }
  const page=await watchPage(s.base+address,{
    first:"void ("+exercise+")("+run+")",
    read:'({step:window.step,notice:document.querySelector(".pi-status")?.textContent})',
    dir:s.dir,open:4800,
  });
  assert.equal(page.step,"finished", JSON.stringify(page));
}

test("Classic submits the current draft version after an edit",{skip:NO_CLASSIC},async t=>{
  needsTheTool();
  const key=randomUUID();
  const service=await fakeZernio({key,steps:0});
  t.after(()=>service.stop());
  const s=await startServer({config:{socials:{base:service.base}},env:{ZERNIO_API_KEY:key}});
  t.after(()=>s.stop());
  await s.post("/api/socials-posts",{project:"general",for:"x",text:"Original",to:["1001"]});
  await check(s,"/classic/index.html",async wait=>{
    (await wait("#side-tabs [role=tab]",n=>n.textContent==="Socials")).click();
    (await wait('#net-tabs [data-net="x"]')).click();
    (await wait(".post-act",n=>n.textContent==="Open")).click();
    const input=await wait("#post-input");
    input.value="Final";
    input.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait("#post-send")).click();
    (await wait("#post-go")).click();
    await wait(".post-target.is-published");
  });
  const {posts}=(await s.get("/api/socials")).body;
  assert.equal(posts.length,1);
  assert.equal(posts[0].text,"Final");
  assert.equal(service.posts.size,1);
});

test("Finish privately keeps the note local and clears the reply",async t=>{
  needsTheTool();
  const s=await startServer({});
  t.after(()=>s.stop());
  const route="/api/project-inbox/general";
  await s.post(route,{action:"create-work",title:"Internal review"});
  await check(s,"/?tab=inbox&project=general",async wait=>{
    const row=await wait(".pi-work[data-state=active]");
    if(!row.open)row.querySelector("summary").click();
    const field=await wait("#work-reply");
    field.value="Keep the internal context";
    field.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait("[data-work-action=finish-private]")).click();
    (await wait("[data-work-view=done]")).click();
    const done=await wait(".pi-work[data-state=done]");
    if(!done.open)done.querySelector("summary").click();
    await wait(".pi-work p",n=>n.textContent==="Keep the internal context");
  });
  await s.restart();
  const response=await fetch(s.base+route,{headers:{Cookie:s.pass}});
  assert.equal(response.status,200);
  const [item]=(await response.json()).work;
  assert.equal(item.status,"done");
  assert.equal(item.reply,"");
  assert.equal(item.privateNote,"Keep the internal context");
  assert.equal(item.history.at(-1).action,"finish-private");
});
