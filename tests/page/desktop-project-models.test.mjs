import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fakeAgent, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const agents = ["codex", "claude", "hermes", "grok"];
let s;

before(async () => {
  needsTheTool();
  // Only the Codex stand-in answers /status. Its plan changes while the picker
  // is on screen. The smaller models expose different effort levels per agent.
  s = await startServer({ agents: dir => agents.map(id => fakeAgent(id, path.join(dir, id + ".jsonl"), {
    models:"option", model:"big", effort:"low", startsAt:"low", status:id === "codex",
    levels:id === "grok" ? "low:Low,high:High" : "low:Low,medium:Medium",
    levelsSmall:id === "grok" ? "low:Low,medium:Medium" : "low:Low,high:High",
  })) });
});

after(async () => s?.stop());

// These steps run in the same WebKit window as the desktop app. Only the
// agents are fakes. The roster, model discovery, quota events and rooms are real.
async function exercise(mode, prompt) {
  const wait = async (selector, matches = () => true) => {
    window.step = selector;
    for (;;) {
      const item = [...document.querySelectorAll(selector)].find(node =>
        node.getClientRects().length && !node.disabled && !node.closest("[inert]") && matches(node));
      if (item) return item;
      await new Promise(resolve => setTimeout(resolve, 35));
    }
  };
  const press = async label => (await wait("#wb-content button", node => node.textContent.trim() === label)).click();
  const lead = '.pm-trigger[data-index="0"][data-agent="codex"]';
  const panel = ".pm-picker:popover-open";
  async function choose(kind, id) {
    const selector = panel + " .pm-" + kind + '[data-id="' + id + '"]';
    (await wait(selector)).click();
    await wait(selector + '[aria-checked="true"]');
  }
  async function configure(level) {
    await choose("model", "small");
    await choose("effort", level);
    await wait(panel + ' .pm-model[data-id="small"][aria-checked="true"]');
    document.querySelector(panel).hidePopover();
  }
  try {
    const field = await wait("#wb-prompt");
    field.value = prompt;
    field.dispatchEvent(new Event("input", { bubbles:true }));
    (await wait(lead)).click();
    await wait(lead + " .pm-usage", el => el.textContent.includes("82%"));
    await wait(panel + " .pm-plan", () => document.querySelector(panel).textContent.includes("60%"));
    window.plan = [...document.querySelectorAll(panel + " .pm-plan")].map(el => el.textContent).join(" ");
    if (mode === "One") {
      await choose("agent", "claude");
      const other = await wait('.pm-trigger[data-index="0"][data-agent="claude"]');
      window.other = other.textContent;
      await choose("agent", "codex");
    }
    await configure("high");
    if (mode !== "One") {
      await press(mode);
      (await wait('.pm-trigger[data-index="1"][data-agent="claude"]')).click();
      await choose("agent", "grok");
      await configure("medium");
    }
    window.crew = [...document.querySelectorAll("#wb-content .pm-trigger")].map(btn => btn.dataset.agent);
    window.lead = (await wait(lead)).textContent;
    await press("Open chat draft");
    await wait("#input", el => el.value === prompt);
    window.step = "done";
  } catch (error) { window.step += " / " + String(error); }
}

for (const [mode, crew] of [["One", ["codex"]], ["Compare", ["codex","grok"]], ["Swarm", ["codex","grok","hermes"]]]) {
  test("Project " + mode + " carries agent, model and effort into an unsent chat, with live plan limits", async () => {
    const project = (await s.post("/api/projects", {name:"Draft " + mode})).body.id;
    const prompt = "Check this " + mode + " draft.";
    const seen = await watchPage(s.base + "/?tab=chats&view=draft&project=" + encodeURIComponent(project), {
      dir:s.dir, open:5600,
      first:"void (" + exercise + ")(" + JSON.stringify(mode) + "," + JSON.stringify(prompt) + ")",
      read:'({step:window.step,crew:window.crew,lead:window.lead,other:window.other,plan:window.plan,room:location.hash.slice(1),draft:document.querySelector("#input")?.value})',
    });
    assert.equal(seen.step, "done", JSON.stringify(seen));
    assert.deepEqual(seen.crew, crew);
    assert.match(seen.lead, /Small 1/);
    assert.match(seen.lead, /High/i);
    assert.match(seen.lead, /82%/);
    assert.match(seen.plan, /82%/);
    assert.match(seen.plan, /60%/);
    if (mode === "One") assert.doesNotMatch(seen.other, /\d+%/);
    assert.equal(seen.draft, prompt);

    const state = (await s.get("/api/state")).body;
    const room = state.rooms.find(r => r.id === seen.room);
    assert.equal(room?.project, project);
    assert.equal(room.mode, mode.toLowerCase());
    assert.equal(room.one, mode !== "Compare");
    assert.deepEqual(room.to, mode === "Compare" ? crew : ["codex"]);
    assert.deepEqual(room.picks.codex, {model:"small",effort:"high"});
    if (mode !== "One") assert.deepEqual(room.picks.grok, {model:"small",effort:"medium"});
    if (mode === "Swarm") {
      assert.equal(room.lead, "codex");
      assert.deepEqual(room.workerConfig.grok, {count:1,model:"small",effort:"medium"});
      assert.equal(room.workerConfig.hermes.count, 1);
      assert.equal(room.workerConfig.claude.count, 0);
    }
    assert.equal(room.count, 0);
    assert.deepEqual((await s.get("/api/rooms/" + room.id + "/messages")).body, []);
    assert.equal(state.turns.length, 0);
    for (const agent of state.agents) {
      assert.deepEqual([agent.model, agent.effort], ["big", "low"], agent.id + " defaults unchanged");
      assert.deepEqual(s.prompts(path.join(s.dir, agent.id + ".jsonl")), [], "No prompts sent to " + agent.id);
    }
  });
}

test("Chats opens the original composer and preserves its draft, model and effort across tabs", async () => {
  const project = (await s.post("/api/projects",{name:"Original composer"})).body.id;
  const room = (await s.post("/api/rooms",{project,one:true,to:["codex"]})).body.id;
  const run = async () => {
    async function wait(sel, text = "") {
      window.step = sel;
      for (;;) {
        const node=[...document.querySelectorAll(sel)].find(n=>n.getClientRects().length && !n.disabled && n.textContent.includes(text));
        if (node) return node;
        await new Promise(resolve=>setTimeout(resolve,40));
      }
    }
    const tab = async name=>(await wait(".nav-label",name)).click();
    const use = async key=>(await wait('#crew:popover-open [data-key="'+key+'"]')).click();
    try {
      await wait("#stage.is-empty .hero h2","What's the ask?");
      const input=await wait("#input");
      input.value="Keep this draft";
      input.dispatchEvent(new Event("input",{bubbles:true}));
      (await wait("#crew-chip")).click();
      await use("agent:codex");
      await use("model:small");
      await use("effort:high");
      await wait("#crew:popover-open .pm-plan","82%");
      await wait("#crew:popover-open .pm-plan","60%");
      window.limits = document.querySelector("#crew .pm-plan").textContent;
      document.querySelector("#crew").hidePopover();
      await tab("Inbox");
      await wait("#inbox-sources");
      await tab("Chats");
      await wait("#stage.is-empty #crew-chip","High");
      await wait("#input");
      window.step="done";
    } catch(e) { window.step += " / " + String(e); }
  };
  const data=await watchPage(s.base+"/?tab=chats&project="+project+"#"+room,{
    first:"void ("+run+")()",open:7100,dir:s.dir,
    read:'({step:window.step,limits:window.limits,chip:document.querySelector("#crew-chip").textContent,draft:document.querySelector("#input").value,room:location.hash.slice(1),workbench:!!document.querySelector("#wb-prompt")})'
  });
  assert.equal(data.step,"done",JSON.stringify(data));
  assert.match(data.limits,/82%.*60%/);
  assert.match(data.chip,/Small 1.*High/);
  assert.equal(data.draft,"Keep this draft");
  assert.equal(data.room,room);
  assert.equal(data.workbench,false);
  const saved = (await s.get("/api/state")).body.rooms.find(r=>r.id===room);
  assert.deepEqual(saved.picks.codex,{model:"small",effort:"high"});
  assert.equal(saved.count,0);
});
