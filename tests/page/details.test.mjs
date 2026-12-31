// The details of a chat, on the page: a button in the chat's top bar opens a panel that says where the agents
// work, and for each agent in the chat how full its memory is, what is left of its plan and when that resets,
// and which connectors it was handed. Then the files the agents made.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let room;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { status: true, usage: "50000/200000" }),
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { usage: "30000/1000000", limit: { status: "allowed", rateLimitType: "seven_day", utilization: 0.1, resetsAt: 1795500000 } }),
      fakeAgent("grok", path.join(dir, "grok.jsonl")),
    ],
    prepare: ({ userHome }) => fs.writeFileSync(path.join(userHome, ".claude.json"), JSON.stringify({ mcpServers: { weather: { command: "node", args: ["weather.js"] } } })),
  });
  await s.post("/api/connectors", { name: "weather", on: true });
  room = await s.newRoom();
  for (const agent of ["codex", "claude"]) {
    await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: [agent] });
    await s.answerFrom(room, agent);
  }
  // Asking for the details makes the server read Codex's status: wait until that is in.
  await s.get(`/api/rooms/${room}/details`);
  for (let tries = 0; tries < 200 && !(await s.get("/api/state")).body.agents.find((agent) => agent.id === "codex").plan; tries++) await sleep(50);
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const open = 'document.querySelector("#details-open").click()';
const page = async (read, { flow = steps(open, "await wait(600)"), at = room, wait = 2400 } = {}) => watchPage(`${s.base}/#${at}`, { first: flow, open: wait, read, dir: s.dir });
const words = (query) => `(document.querySelector(${JSON.stringify(query)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
const AGENTS = `[...document.querySelectorAll("#panel .detail-agent")].map((card) => ({
  name: card.querySelector(".detail-name").textContent.trim(),
  context: card.querySelector(".detail-context")?.textContent.replace(/\\s+/g, " ").trim() || "",
  bar: card.querySelector(".detail-context .meter i")?.style.width || "",
  plan: [...card.querySelectorAll(".detail-plan")].map((row) => row.textContent.replace(/\\s+/g, " ").trim()),
  left: [...card.querySelectorAll(".detail-plan .meter i")].map((bar) => bar.style.width),
  connectors: card.querySelector(".detail-connectors")?.textContent.replace(/\\s+/g, " ").trim() || "",
}))`;

test("a chat has a Details button in its top bar; it opens a panel that says where the agents work", async () => {
  const seen = await page(`({ button: document.querySelector("#details-open")?.getAttribute("aria-label") || "", pressed: document.querySelector("#details-open")?.getAttribute("aria-pressed"), title: ${words("#panel h2")}, where: ${words("#panel .details-where")} })`);
  assert.equal(seen.button, "Details of this chat");
  assert.deepEqual([seen.pressed, seen.title], ["true", "Details"]);
  assert.match(seen.where, /^This Mac · .+\/files$/, seen.where);
});

test("each agent in the chat shows how full its memory is, as a bar and in words", async () => {
  const agents = Object.fromEntries((await page(AGENTS)).map((item) => [item.name, item]));
  assert.deepEqual(Object.keys(agents), ["Codex", "Claude"]);
  assert.deepEqual([agents.Codex.context, agents.Codex.bar], ["Context 25% used · 50k of 200k", "25%"]);
  assert.deepEqual([agents.Claude.context, agents.Claude.bar], ["Context 3% used · 30k of 1M", "3%"]);
});

test("it shows what is left of each agent's plan and when that resets", async () => {
  const agents = Object.fromEntries((await page(AGENTS)).map((item) => [item.name, item]));
  assert.deepEqual(agents.Codex.plan, ["5h limit 82% left · resets 15:00", "Weekly limit 60% left · resets Nov 27"]);
  assert.deepEqual(agents.Codex.left, ["82%", "60%"]);
  assert.equal(agents.Claude.plan.length, 1);
  assert.match(agents.Claude.plan[0], /^Weekly limit 90% left · resets [A-Z][a-z]{2} \d/, agents.Claude.plan[0]);
});

test("it names the connectors each agent was handed in this chat", async () => {
  const agents = Object.fromEntries((await page(AGENTS)).map((item) => [item.name, item]));
  assert.equal(agents.Codex.connectors, "Connectors: weather");
  assert.equal(agents.Claude.connectors, "No connectors were handed over.");
});

test("agents that are not in the chat are named in one line, and a chat without files says so", async () => {
  const seen = await page(`({ others: ${words("#panel .details-others")}, files: ${words("#panel .details-files")} })`);
  assert.deepEqual(seen, { others: "Not in this chat: Grok.", files: "No files were made here yet." });
});

test("an agent whose program says nothing about its plan or its memory says so in plain words", async () => {
  const other = await s.newRoom();
  await s.post(`/api/rooms/${other}/messages`, { text: "Hello.", to: ["grok"] });
  await s.answerFrom(other, "grok");
  const agents = await page(AGENTS, { at: other });
  assert.deepEqual(agents.map((item) => [item.name, item.context, item.plan]), [["Grok", "Context: Grok has not said how full its memory is.", ["Plan: what is left is not known."]]]);
});

test("the first screen has the button too: before anyone is asked, the panel says that no agent has answered here", async () => {
  const empty = (await s.post("/api/rooms", { project: (await s.get("/api/state")).body.projects[0].id })).body.id;
  const seen = await page(`({ cards: document.querySelectorAll("#panel .detail-agent").length, says: ${words("#panel .details-none")} })`, { at: empty });
  assert.deepEqual(seen, { cards: 0, says: "No agent has answered here yet." });
});
