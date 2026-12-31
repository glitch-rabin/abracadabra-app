// After the server comes back (a restart, a go-live, the Mac waking up) the page reads every agent's list of models
// again: the crew picker never shows only Auto. Checked in the hidden WebKit window, on a private server with
// free stand-in agents.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool } from "./window.mjs";
import { look, steps, KEY } from "./calm.mjs";

let s;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  s = await startServer({ agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option" }), fakeAgent("claude", path.join(dir, "claude.jsonl"))] });
});

after(async () => {
  await s?.stop();
});

const CHIP_OPEN = 'document.querySelector("#crew-chip").click(); await wait(700)';
const MODELS = `[...document.querySelectorAll('#crew .crew-col[data-col="model"] .crew-row .crew-name')].map((n) => n.textContent.trim())`;

test("after the server comes back, the crew picker still lists every model", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { mode: "one", oneAgent: "codex", one: true, to: ["codex"] });
  const flow = steps(CHIP_OPEN, `window.__before = ${MODELS}`, KEY({ key: "Escape" }), "await wait(9000)", CHIP_OPEN, "await wait(1500)");
  const seen = look(s, room, `({ before: window.__before, after: ${MODELS} })`, { flow });
  await sleep(4500); // the page is open and has read the list once
  await s.restart(); // it hears the server go and come back (it tries again every 3 seconds) and loads again
  const { before: was, after: now } = await seen;
  assert.ok(was.length > 1, `the list was read before: ${JSON.stringify(was)}`);
  assert.deepEqual(now, was, "the same models after the server came back");
});
