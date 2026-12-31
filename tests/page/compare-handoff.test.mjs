import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fakeAgent, fakeModelServer, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("Compare can draft a synthesis or critique with one chosen agent without a new turn", async t => {
  needsTheTool();
  const s = await startServer({
    agents: dir => [
      fakeAgent("codex", path.join(dir, "codex.log"), { says: "Try the shorter headline.", models: "option", model: "big" }),
      fakeAgent("claude", path.join(dir, "claude.log"), { says: "Lead with the benefit.", models: "option", model: "big" }),
    ],
  });
  t.after(() => s.stop());
  const to = ["codex", "claude"];
  const picks = { claude: { model: "small", effort: "high" } };
  const room = (await s.post("/api/rooms", { mode: "compare", compare: to, to, picks })).body.id;
  const url = "/api/rooms/" + room + "/messages";
  await s.post(url, { text: "What should we test?", to });
  for (const id of to) await s.answerFrom(room, id);
  const before = (await s.get(url)).body;

  const run = async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const $ = selector => document.querySelector(selector);
    const choose = action => {
      $('.compare-handoff [aria-label="' + action + '"]').click();
      const options = [...document.querySelectorAll("#menu:popover-open .menu-item")];
      options.find(node => node.querySelector(".menu-label").textContent === "Claude").click();
    };
    while (!$(".compare-handoff")) await wait(25);
    const input = $("#input");
    input.value = "Keep this short.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    choose("Combine answers");
    window.combined = input.value;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    choose("Critique");
    window.critique = input.value;
    input.value += "\nFocus on evidence.";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const seen = await watchPage(s.base + "/?tab=chats#" + room, {
    dir: s.dir, open: 3000, first: "void (" + run + ")()",
    read: '({combined:window.combined,critique:window.critique,draft:document.querySelector("#input").value})',
  });
  assert.match(seen.combined, /^Keep this short\.\n\nCombine/);
  assert.match(seen.critique, /^Critique/);
  for (const draft of [seen.combined, seen.critique]) {
    assert.match(draft, /> What should we test\?/);
    assert.match(draft, /> Try the shorter headline\./);
    assert.match(draft, /> Lead with the benefit\./);
  }
  assert.equal(seen.draft, seen.critique + "\nFocus on evidence.");
  const state = (await s.get("/api/state")).body;
  const saved = state.rooms.find(r => r.id === room);
  assert.equal(saved.mode, "one");
  assert.deepEqual(saved.to, ["claude"]);
  assert.deepEqual(saved.compare, to);
  assert.deepEqual(saved.picks.claude, picks.claude);
  assert.equal(state.turns.length, 0);
  assert.deepEqual((await s.get(url)).body, before);
});

test("Compare offers a retry for an interrupted answer and only lets the complete one advance", async t => {
  needsTheTool();
  const model = await fakeModelServer();
  const s = await startServer({agents: dir => [
    fakeAgent("claude", path.join(dir, "claude.log")),
    {id:"local", name:"Local", kind:"openai", baseUrl:model.baseUrl, model:"echo"},
  ]});
  t.after(async () => {await s.stop(); model.stop()});
  const to = ["claude", "local"];
  const room = (await s.post("/api/rooms", {mode:"compare", compare:to, to})).body.id;
  await s.post("/api/rooms/" + room + "/messages", {text:"Prepare the report.\nfail after writing: Partial report", to});
  for (const id of to) await s.answerFrom(room, id);
  const check = () => {
    const takes = [...document.querySelectorAll(".round.is-compare .take")];
    return {
      actions: takes.map(take => take.querySelector(".acts .keep")?.textContent.trim()),
      status: takes.map(take => take.querySelector(".take-status")?.textContent || ""),
      fitting: takes.every(take => take.scrollWidth <= take.clientWidth + 1),
      combined: !!document.querySelector(".compare-handoff"),
      heading: document.querySelector(".round-head b")?.textContent,
    };
  };
  const seen = await watchPage(s.base + "/?tab=chats#" + room, {
    dir:s.dir, size:"950x700", open:2000, read:"(" + check + ")()",
  });
  assert.deepEqual(seen, {actions:["Ask again","Use this one"], status:["Failed",""], fitting:true, combined:false, heading:"1 answer"});
});
