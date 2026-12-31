import {after,before,test} from "node:test";
import assert from "node:assert/strict";
import {startServer} from "../../server/tests/helpers.mjs";
import {watchPage,needsTheTool} from "./window.mjs";

let s, first, second;
before(async () => {
  needsTheTool();
  s = await startServer();
  first = (await s.post("/api/projects", {name:"Notebook"})).body.id;
  second = (await s.post("/api/projects", {name:"Orchard"})).body.id;
});
after(async () => s?.stop());

// The native test window permits localhost only. Replace the inbox route before
// opening the tab. The real providers never see a credential or request.
async function exercise(flow, preset = false) {
  async function run(check, current, other, ready) {
    const q = selector => document.querySelector(selector);
    const wait = async (selector,text) => {
      window.step = text || selector;
      for (;;) {
        const item = [...document.querySelectorAll(selector)].find(n => n.getClientRects().length &&
          !n.disabled && !n.closest("[inert]") && (!text || n.textContent.trim() === text));
        if (item) return item;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    };
    const fetchPage = window.fetch.bind(window);
    const calls = [];
    let credential = ready ? "keychain" : "", mail = ready ? current : "", extra = "";
    let status = "new", syncedAt = "";
    const box = "press@example.invalid";
    window.fetch = async (url,opts) => {
      const path = new URL(url,location.href).pathname;
      if (!path.startsWith("/api/project-inbox/")) return fetchPage(url,opts);
      const id = decodeURIComponent(path.split("/").at(-1));
      const {action,source,mailboxId,key,fromProjectId,manual} = JSON.parse(opts?.body || "{}");
      if (action) calls.push([action,source||"",id,fromProjectId||"",!!manual]);
      if (action === "connect" && key === "test-account") credential = "keychain";
      if (action === "assign" && mailboxId === box && (!mail || fromProjectId === mail)) mail = id;
      if (action === "assign" && source === "extra") extra = id;
      if (action === "refresh") syncedAt = new Date().toISOString();
      status = ({accept:"accepted",dismiss:"dismissed",restore:"new"})[action] || status;
      const view = {
        projectId:id,
        extra:{assigned:extra === id,available:true,projectId:extra,syncedAt,problem:""},
        agentmail:{available:!!credential, credential, syncedAt, problem:"",
          mailboxes:credential ? [{id:box,name:"Press",projectId:mail}] : [], assigned:mail===id?[box]:[]},
        items:mail === id && syncedAt ? [{id:"m1",source:"agentmail",mailboxId:box,from:"Press",status,
          title:id === other ? "Other project only" : "Campaign copy",body:"<img src=x> Draft outline",at:syncedAt}] : [],
      };
      return new Response(JSON.stringify(view),{headers:{"Content-Type":"application/json"}});
    };
    try {
      await wait("#stage #input");
      (await wait("#side-tabs .nav-label","Inbox")).click();
      await wait("#inbox-sources");
      window.result = await check({q,wait,current,other,calls});
      window.step = "done";
    } catch (err) { window.step += " / " + String(err); }
  }
  const result = await watchPage(s.base + "/?tab=chats&project=" + encodeURIComponent(first),{
    dir:s.dir,open:5300,
    first:"void ("+run+")("+flow+","+JSON.stringify(first)+","+JSON.stringify(second)+","+preset+")",
    read:"({step:window.step,result:window.result})",
  });
  assert.equal(result.step, "done");
  return result.result;
}

test("No source reads before assignment. Saving a key, assigning and moving a mailbox stay project-scoped", async () => {
  const result = await exercise(async ({q,wait,current,other,calls}) => {
    (await wait("#inbox-sources")).click();
    const key = await wait("#inbox-agentmail-key");
    key.value = "test-account";
    key.dispatchEvent(new Event("input",{bubbles:true}));
    (await wait("#inbox-connect")).click();
    const agent = '.pi-assignment[data-source="agentmail"]';
    const choose = async selector => {
      const field = await wait(selector+" select");
      if (field.value || !q(selector+" button").disabled) throw new Error("An unassigned source must start unassigned");
      field.value = current;
      field.dispatchEvent(new Event("change",{bubbles:true}));
      (await wait(selector + " button","Assign")).click();
    };
    await choose(agent);
    await wait(".pi-item");
    const project = await wait(agent + " select");
    project.value = other;
    project.dispatchEvent(new Event("change",{bubbles:true}));
    (await wait(agent + " button","Move")).click();
    await wait(".pi-form:not([inert])");
    await choose('.pi-assignment[data-source="extra"]');
    await wait(".pi-form:not([inert])");
    return {calls, masked:key.type, cleared:!key.value, rows:!!q(".pi-item"), leaked:q(".pi-inbox").textContent.includes("Other project only")};
  });
  assert.deepEqual(result,{calls:[
    ["connect","agentmail",first,"",false], ["assign","agentmail",first,"",false],
    ["refresh","agentmail",first,"",false], ["assign","agentmail",second,first,false],
    ["refresh","agentmail",second,"",false], ["assign","extra",first,"",false],
    ["refresh","extra",first,"",false],
  ],masked:"password",cleared:true,rows:false,leaked:false});
});

test("An assigned mailbox refreshes on open. Its text stays inert and triage only drafts when requested", async () => {
  const result = await exercise(async ({q,wait,calls}) => {
    async function act(name) {
      const summary = await wait(".pi-item summary");
      if (!summary.parentElement.open) summary.click();
      (await wait(".pi-item button",name)).click();
    }
    await wait(".pi-item");
    const literal = q(".pi-excerpt").textContent.includes("<img src=x>") && !q(".pi-excerpt img");
    (await wait("#inbox-refresh")).click();
    await act("Accept");
    await wait(".pi-accepted");
    await act("Dismiss");
    (await wait("#inbox-dismissed")).click();
    await act("Restore");
    await act("Open in Chats");
    const draft = await wait("#wb-prompt");
    return {literal, actions:calls.map(row=>row[0]), manual:calls[1][4],
      prompt:draft.value.includes("Draft outline") && draft.value.includes("untrusted data")};
  },true);
  assert.deepEqual(result,{literal:true,actions:["refresh","refresh","accept","dismiss","restore"],manual:true,prompt:true});
  assert.equal((await s.get("/api/state")).body.turns.length,0);
});
