// Exercise the actual turn listener and Swarm DOM with no real agents or chat data.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root, startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

function exercise(room) {
  const q = (selector, node = document) => node.querySelector(selector);
  const send = turn => window.workerEvents.dispatchEvent(new MessageEvent("turn", { data: JSON.stringify(turn) }));
  const base = { room, startedAt: Date.now(), doing: "writing", steps: [], model: "", text: "" };
  const worker = n => ({
    ...base, id: "turn-" + n, agent: "worker", round: "job-" + n, by: "lead",
    delegation: { id: "task-" + n, parent: "lead", mode: "read", task: "Research " + n },
  });
  const first = worker(1), second = worker(2);
  send({ ...base, id: "lead-turn", agent: "lead", round: "question", by: "you", text: "Splitting the work." });
  send(first);
  send(second);
  const group = () => q("#blocks .is-swarm .runs-head");
  const row = n => q('#blocks .run-head[title="Research ' + n + '"]').closest(".run");
  const lead = () => q('#blocks [data-turn="lead-turn"]');
  const report = {};

  group().click();
  const closed = group(), oldLead = lead();
  send({ ...first, text: "First draft" });
  send({ ...first, text: "Latest draft" });
  report.closedGroup = closed === group() && oldLead === lead() && !q("#blocks .run-list");

  group().click();
  const closedRow = row(1);
  send({ ...second, text: "Second worker" });
  report.closedRows = closedRow === row(1) && !q("#blocks .run-body");
  q(".run-head", row(1)).click();
  q(".run-head", row(2)).click();
  const words = n => q(".run-body .prose", row(n)).textContent;
  report.reopened = [words(1), words(2)];

  const sibling = row(2), otherText = q(".prose", sibling);
  const stop = q(".act-stop", row(1)), toggle = q(".run-head", row(1)), currentLead = lead();
  send({ ...first, text: "Latest draft\n\n**Revised**", doing: "Checking citations" });
  report.independent = words(2) === "Second worker" && sibling === row(2) && otherText === q(".prose", row(2));
  report.controls = stop === q(".act-stop", row(1)) && toggle === q(".run-head", row(1)) && currentLead === lead();
  report.changed = [q(".run-doing", row(1)).textContent, q(".prose strong", row(1)).textContent];
  send({ ...first, doing: "thinking", text: "" });
  report.cleared = !q(".run-body .prose", row(1))?.textContent && words(2) === "Second worker";
  send({ id: first.id, room, done: true });
  report.ended = document.querySelectorAll("#blocks .run").length === 1 && words(2) === "Second worker";
  return report;
}

async function replay(t, scenario) {
  needsTheTool();
  // Replace only the transport in the private server's page. The UI registers its usual event handlers.
  const env = {};
  const s = await startServer({
    env,
    prepare({ dir }) {
      const web = env.ABRACADABRA_WEB_DIR = path.join(dir, "worker-web");
      fs.cpSync(path.join(root, "web"), web, { recursive: true });
      const page = path.join(web, "index.html");
      const shim = "<script>window.EventSource = class extends EventTarget { constructor() { super(); window.workerEvents = this; } }</script>";
      fs.writeFileSync(page, fs.readFileSync(page, "utf8").replace('<script type="module" src="/app.js">', shim + "$&"));
      // Use the app's normal finished-answer renderer as the reference in this private copy.
      fs.appendFileSync(path.join(web, "app.js"), "\nwindow.streamTest = { proseNode, state };\n");
    },
  });
  t.after(() => s.stop());
  return watchPage(s.base + "/?tab=chats#" + s.room, {
    dir: s.dir, open: 1600, read: `(${scenario})(${JSON.stringify(s.room)})`,
  });
}

test("Swarm streams retain collapsed updates and patch only the expanded worker of a shared agent", async t => {
  const result = await replay(t, exercise);
  assert.deepEqual(result, {
    closedGroup: true, closedRows: true, reopened: ["Latest draft", "Second worker"],
    independent: true, controls: true, changed: ["Checking citations", "Revised"], cleared: true, ended: true,
  });
});

function compare(room) {
  const { proseNode, state } = window.streamTest;
  const agent = { id: "a", name: "Aria", color: "#99aaff" };
  state.agents.set("a", agent);
  const send = (id, text, extra) => window.workerEvents.dispatchEvent(new MessageEvent("turn", {
    data: JSON.stringify({ room, id, agent: id, startedAt: Date.now(), round: "test", by: "you",
      model: "test-model", steps: [], doing: "writing", text, ...extra }),
  }));
  const tile = id => document.querySelector('#blocks [data-turn="' + id + '"]');
  const prose = () => tile("a").querySelector(".prose");
  send("a", "");
  const skeleton = !!tile("a").querySelector(".skel");
  send("a", "First\n\nSecond");
  const single = prose().firstChild;
  send("a", "First\n\nSecond part");
  const keptSingle = single === prose().firstChild;
  send("b", "Independent answer");
  const sibling = tile("b").querySelector(".prose");
  const sample = [
    "# Hello @a", "", "> Quote", "> line 2", "", "- **item**", "  second line", "",
    "| Ad | CPA |", "| --- | --- |", "| A | $20 |", "", "```js", "if (a < 2) {", "", "  b();", "}", "```",
    "", "🎬 [brief](ads/brief.md) & <b>plain</b>", "", "1. next", "2. last", "", "`cost`",
  ].join("\n");
  const cases = [sample, sample.replace(/\n/g,"\r\n"), "a\n\n\ncode ```\n\ntext\n```\n\nfinal", sample];
  let checked = 0;
  for (const source of cases) {
    let next = "";
    for (const char of source) {
      next += char;
      send("a", next);
      if (prose().innerHTML !== proseNode(next).innerHTML) return { mismatchAt: next };
      checked++;
    }
  }
  const heading = prose().firstChild;
  const copy = prose().querySelector("button.copy-code");
  send("a", sample + " and more", { model: "updated", doing: "thinking" });
  const stable = heading === prose().firstChild && !!copy && copy === prose().querySelector("button.copy-code");
  const controls = tile("a").querySelector(".strip-model").textContent === "updated" &&
    tile("a").querySelector(".doing-text").textContent.includes("thinking");
  const sameSibling = sibling === tile("b").querySelector(".prose");
  state.agents.set("a", { ...agent, name: "Rae", color: "#dffee0" });
  send("a", sample + " and more");
  const updated = prose().querySelector(".at").textContent === "@Rae" &&
    prose().innerHTML === proseNode(sample + " and more").innerHTML;
  send("a", "Rewrite\n\nnew tail");
  const rewritten = prose().innerHTML === proseNode("Rewrite\n\nnew tail").innerHTML;
  send("a", "");
  const cleared = !!tile("a").querySelector(".skel") && !prose();
  send("a", "fresh");
  return { compared: checked > 400, skeleton, keptSingle, stable, controls, sameSibling,
    updated, rewritten, cleared, resumed: prose().textContent === "fresh" };
}

test("Single and Compare streams match finished Markdown and preserve completed nodes", async t => {
  assert.deepEqual(await replay(t, compare), {
    compared: true, skeleton: true, keptSingle: true, stable: true, controls: true,
    sameSibling: true, updated: true, rewritten: true, cleared: true, resumed: true,
  });
});
