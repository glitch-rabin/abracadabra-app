import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeAgent, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("Codex rejection has one retry for the original question and uses a newly selected model only on click", async (t) => {
  needsTheTool();
  const s = await startServer({
    agents: dir => [fakeAgent("codex", path.join(dir, "stand-in.log"), { models: "option", model: "big" })],
  });
  t.after(() => s.stop());
  const room = (await s.post("/api/rooms", { one: true, to: ["codex"], picks:{codex:{model:"gone"}} })).body.id;
  const failure = { from: "codex", by: "you", kind: "msg", round: "original", text: "The 'gone' model is not supported when using Codex with a ChatGPT account." };
  const records = [
    { id: "original", kind: "msg", from: "you", to: ["codex"], text: "Read the first request." },
    { id: "failed", ...failure },
    { id: "second", kind: "msg", from: "you", to: [], text: "An unrelated later note." },
    { id: "failed-again", ...failure },
  ];
  fs.appendFileSync(path.join(s.home, "rooms", room, "log.jsonl"),
    records.map(m => JSON.stringify({ ...m, room, ts: new Date().toISOString() }) + "\n").join(""));
  await s.restart();
  await s.get("/api/agents/codex/models");
  const run = async () => {
    async function wait(selector, words = "") {
      window.step = selector + " " + words;
      for (;;) {
        const node = document.querySelector(selector);
        if (node?.getClientRects().length && !node.disabled && node.textContent.includes(words)) return node;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    await wait(".codex-retry", "Big 2");
    window.before = {
      retries: document.querySelectorAll(".codex-retry").length,
      answers: document.querySelectorAll(".take").length,
      beside: document.querySelector("#m-original").nextElementSibling.classList.contains("note"),
    };
    const input = await wait("#input");
    input.value = "Keep this draft";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    (await wait("#crew-chip")).click();
    (await wait('#crew:popover-open [data-key="agent:codex"]')).click();
    (await wait('#crew:popover-open [data-key="model:small"]')).click();
    document.querySelector("#crew").hidePopover();
    const retry = await wait(".codex-retry", "Small 1");
    retry.click();
    retry.click();
    await wait(".take:not(.is-live)");
    window.step = "done";
  };
  const seen = await watchPage(s.base + "/?tab=chats#" + room, {
    dir: s.dir, open: 4000, first: "void (" + run + ")()",
    read: '({step:window.step,before:window.before,draft:document.querySelector("#input")?.value,retries:document.querySelectorAll(".codex-retry").length})',
  });
  assert.equal(seen.step, "done", JSON.stringify(seen));
  assert.deepEqual(seen.before, { retries: 1, answers: 0, beside: true });
  assert.equal(seen.retries, 0);
  assert.equal(seen.draft, "Keep this draft");
  const sent = s.lines(path.join(s.dir, "stand-in.log")).filter(line => line.prompt);
  assert.deepEqual(sent.map(line => line.model), ["small"]);
  const messages = (await s.get("/api/rooms/" + room + "/messages")).body;
  assert.equal(messages.find(m => m.from === "codex")?.round, "original");
});
