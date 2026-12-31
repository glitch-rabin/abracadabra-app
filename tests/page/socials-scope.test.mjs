import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../../server/tests/helpers.mjs";
import { fakeZernio, ACCOUNTS } from "../../server/tests/fake-zernio.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("The project owns the draft. Browsing all accounts never opts in a posting identity", async t => {
  needsTheTool();
  const key = "stand-in-key-0001";
  const provider = await fakeZernio({ key, accounts: [...ACCOUNTS, { ...ACCOUNTS[0], _id:"1007", username:"orchard" }] });
  t.after(() => provider.stop());
  const s = await startServer({ config:{socials:{base:provider.base}}, env:{ZERNIO_API_KEY:key} });
  t.after(() => s.stop());
  const one = (await s.post("/api/projects",{name:"Studio one"})).body.id;
  const two = (await s.post("/api/projects",{name:"Studio two"})).body.id;
  for (const [text,project] of [["First idea",one],["Second idea",two],["Old idea",undefined]]) {
    const post = (await s.post("/api/socials-posts",{for:"x",text,project})).body;
    assert.equal(post.project,project);
  }
  async function run() {
    const q = selector => document.querySelector(selector);
    const all = selector => [...document.querySelectorAll(selector)];
    const until = async (step,find) => {
      window.step=step;
      while (!find()) await new Promise(done => setTimeout(done,40));
      return find();
    };
    const cards = () => all("#deck .post-words").map(n=>n.textContent).sort();
    const choose = async text => {
      q("#socials-scope").click();
      (await until(text,()=>all(".menu-label").find(n=>n.textContent===text))).closest("button").click();
    };
    try {
      (await until("network",()=> q('#net-tabs [data-net="x"]'))).click();
      await until("first",()=>cards().includes("First idea"));
      const first=cards();
      await choose("All accounts");
      await until("older drafts",()=>cards().includes("Old idea"));
      const everything=cards();
      await choose("Studio two");
      await until("second",()=>q("#socials-scope").textContent.includes("Studio two"));
      const second=cards();
      q("#post-new").click();
      const other=await until("choose account",()=>all("#post-to .post-acct").find(n=>n.textContent.includes("orchard")));
      const selected=all('#post-to [aria-pressed="true"]').length;
      const input=q("#post-input");
      input.value="For Orchard";
      input.dispatchEvent(new Event("input",{bubbles:true}));
      const blocked=q("#post-send").disabled;
      other.click();
      q("#post-send").click();
      const ask=(await until("confirmation",()=>q(".post-ask"))).textContent;
      all("#post-send-side button").find(n=>n.textContent==="Not yet").click();
      q("#post-keep").click();
      await until("saved",()=>cards().includes("For Orchard"));
      window.result={first,everything,second,selected,blocked,ask,project:new URL(location.href).searchParams.get("project")};
      window.step="done";
    } catch(err) { window.step += " / "+String(err); }
  }
  const page=await watchPage(s.base+"/?tab=socials&project="+one,{
    dir:s.dir,open:3700,first:"void ("+run+")()",read:"({step:window.step,result:window.result})",
  });
  assert.equal(page.step,"done");
  assert.deepEqual(page.result,{first:["First idea"],everything:["First idea","Old idea","Second idea"],second:["Second idea"],
    selected:0,blocked:true,ask:"Post now to X @orchard?",project:two});
  const saved=(await s.get("/api/socials")).body.posts.find(post=>post.text==="For Orchard");
  assert.equal(saved.project,two);
  assert.deepEqual(saved.to,["1007"]);
  assert.equal(provider.posts.size,0);
});
