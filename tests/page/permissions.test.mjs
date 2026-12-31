// What agents may do without asking is one setting per project, with three choices: Ask first, Change freely,
// Don't ask. It is in plain sight at the top of a chat, it is on the card that asks for your OK (where the
// asking is felt), and it is in the Brief panel as before.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { hasClassic, needsTheTool, watchPage } from "./window.mjs";

let s;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const projectNow = async (id) => (await s.get("/api/state")).body.projects.find((project) => project.id === id);

/** An agent that asks the way Claude does after a plan: its card has two answers that are a yes for more than this once. */
function planner(dir) {
  const [script, log] = [path.join(dir, "planner.json"), path.join(dir, "planner.jsonl")];
  const options = [
    { optionId: "default", name: "Yes, manually approve edits", kind: "allow_once" },
    { optionId: "auto", name: "Yes, and use auto mode", kind: "allow_always" },
    { optionId: "bypass", name: "Yes, and bypass permissions", kind: "allow_always" },
    { optionId: "prefix", name: `Yes, and don't ask again for commands that start with \`${"node scripts/build-the-whole-thing.mjs --with ".repeat(3).trim()}\``, kind: "allow_always" },
    { optionId: "no", name: "No, keep planning", kind: "reject_once" },
  ];
  fs.writeFileSync(script, JSON.stringify({ steps: [{ ask: { toolCallId: "p1", title: "Ready to code?", kind: "switch_mode" }, options }, { say: "Fine." }] }));
  const writer = [path.join(dir, "writer.json"), path.join(dir, "writer.jsonl")];
  fs.writeFileSync(writer[0], JSON.stringify({ modes: ["default", "acceptEdits"], mode: "default", steps: [{ ask: { toolCallId: "w1", title: "Write notes/a.md", kind: "edit" }, options: [{ optionId: "allow-once", name: "Yes", kind: "allow_once" }, { optionId: "allow-with-updates", name: "Yes, allow all edits in notes/ during this session", kind: "allow_always" }, { optionId: "reject", name: "No", kind: "reject_once" }] }, { say: "Fine." }] }));
  return [{ id: "writer", name: "Writer", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "../../server/tests/scripted-agent.mjs"), ...writer], modes: { ask: "default", edit: "acceptEdits" } }, { id: "planner", name: "Planner", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "../../server/tests/scripted-agent.mjs"), script, log] }];
}

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      ...planner(dir),
      fakeAgent("asker", path.join(dir, "asker.jsonl"), { permissions: "ask", asks: "named" }), // asks for an OK before it runs a command
      fakeAgent("codex", path.join(dir, "codex.jsonl")),
    ],
  });
});

after(async () => {
  await s?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const look = (room, read, flow, wait = 3600) => watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read, dir: s.dir });
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
/** A project with that setting, and an empty chat in it. */
const chatIn = async (hands) => {
  const project = (await s.post("/api/projects", { name: `P${Math.random().toString(36).slice(2, 7)}` })).body.id;
  if (hands) await s.post(`/api/projects/${project}`, { hands, ...(hands === "free" ? { agreed: true } : {}) });
  return { project, room: (await s.post("/api/rooms", { project })).body.id };
};
const MENU = `[...document.querySelectorAll("#menu .menu-item")].map((node) => node.querySelector(".menu-label").textContent.trim() + (node.getAttribute("aria-checked") === "true" ? " (now)" : ""))`;

test("the top of a chat says what agents may do in this project, and one click changes it", async () => {
  const { project, room } = await chatIn("ask");
  const seen = await look(
    room,
    `({ before: window.__before, menu: window.__menu, hints: window.__hints, asked: window.__asked, kept: window.__kept, after: ${tidy("#hands-open")} })`,
    steps(
      `window.__before = ${tidy("#hands-open")}`,
      'document.querySelector("#hands-open").click()',
      `window.__menu = ${MENU}`,
      'window.__hints = [...document.querySelectorAll("#menu .menu-item small")].map((node) => node.textContent.trim().length > 20)',
      // The first time on this machine, "Don't ask" says in plain words what it does and waits for a yes.
      '[...document.querySelectorAll("#menu .menu-item")].find((node) => node.textContent.includes("Don\'t ask")).click(); await wait(400)',
      `window.__asked = { open: Boolean(document.querySelector("#confirm")?.open), words: document.querySelector("#confirm")?.textContent || "", top: ${tidy("#hands-open")} }`,
      'document.querySelector("#confirm .confirm-no").click(); await wait(300)',
      `window.__kept = { open: Boolean(document.querySelector("#confirm")?.open), top: ${tidy("#hands-open")} }`,
      'document.querySelector("#hands-open").click()',
      '[...document.querySelectorAll("#menu .menu-item")].find((node) => node.textContent.includes("Don\'t ask")).click(); await wait(400)',
      'document.querySelector("#confirm .confirm-yes").click(); await wait(700)',
    ),
    6800, // the last click comes after about five seconds
  );
  assert.equal(seen.before, "Ask first");
  assert.deepEqual(seen.menu, ["Ask first (now)", "Change freely", "Don't ask"]);
  assert.deepEqual(seen.hints, [true, true, true], "each choice says in a line what it means");
  assert.equal(seen.asked.open, true);
  assert.match(seen.asked.words, /says yes for you/);
  assert.match(seen.asked.words, /commands/);
  assert.equal(seen.asked.top, "Ask first", "nothing changes before the yes");
  assert.deepEqual(seen.kept, { open: false, top: "Ask first" }, "Keep asking leaves it as it was");
  assert.equal(seen.after, "Don't ask");
  assert.equal((await projectNow(project)).hands, "free");
});

test("the card that asks for your OK offers to stop asking in this project: this one gets its yes, and the next is not asked", async () => {
  const { project, room } = await chatIn("ask");
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  for (let tries = 0; tries < 200 && !(await s.get("/api/state")).body.asks.some((ask) => ask.room === room); tries++) await sleep(25);
  const seen = await look(
    room,
    `({ buttons: window.__buttons, cardGone: !document.querySelector(".ask"), top: ${tidy("#hands-open")} })`,
    steps('window.__buttons = [...document.querySelectorAll(".ask .ask-actions button")].map((node) => node.textContent.trim())', 'document.querySelector(".ask .ask-free").click(); await wait(400); document.querySelector("#confirm .confirm-yes")?.click(); await wait(1200)'),
    4200,
  );
  assert.deepEqual(seen.buttons, ["Allow once", "Deny", "Don't ask in this project"]);
  assert.deepEqual([seen.cardGone, seen.top], [true, "Don't ask"]);
  assert.equal((await projectNow(project)).hands, "free");
  assert.equal((await s.answerFrom(room, "asker")).text, "Ran it.", "the command it was waiting for got its yes");
  // The next command is not asked about.
  await s.post(`/api/rooms/${room}/messages`, { text: "run: pwd", to: ["asker"] });
  assert.equal((await s.answerFrom(room, "asker", 1)).text, "Ran it.");
  assert.deepEqual((await s.get("/api/state")).body.asks.filter((ask) => ask.room === room), []);
});

test("the Brief panel has the same three choices, and says what the one in use means", async () => {
  const { room } = await chatIn("free");
  const seen = await look(
    room,
    `({ buttons: [...document.querySelectorAll("#panel .hands-row button")].map((node) => node.textContent.trim() + (node.getAttribute("aria-pressed") === "true" ? " (now)" : "")), says: ${tidy("#panel .hands-about")} })`,
    steps('document.querySelector("#brief-open").click(); await wait(900)'),
  );
  assert.deepEqual(seen.buttons, ["Ask first", "Change freely", "Don't ask (now)"]);
  assert.match(seen.says, /without asking/);
});

test("a question of an agent that read posts by strangers says that it needs a yes of its own, and offers no way round it", async () => {
  const { room } = await chatIn("ask");
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["asker"] });
  await s.answerFrom(room, "asker");
  // It is handed what the feeds show, through its door. Its next question is held.
  const door = s.lines(path.join(s.dir, "asker.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  assert.equal((await fetch(`${s.base}/api/door/workspace/socials-ideas`, { headers: { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "asker", "X-Abracadabra-Room": room } })).status, 200);
  await s.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
  let ask;
  for (let tries = 0; tries < 200 && !ask; tries++, await sleep(25)) ask = (await s.get("/api/state")).body.asks.find((one) => one.room === room);
  assert.equal(ask.held, true);
  const seen = await look(room, '({ words: document.querySelector(".ask .ask-held")?.textContent || "", buttons: [...document.querySelectorAll(".ask .ask-actions button")].map((node) => node.textContent.trim()) })', "", 1500);
  assert.match(seen.words, /strangers/);
  assert.deepEqual(seen.buttons, ["Allow once", "Deny"]);
  await s.post(`/api/asks/${ask.id}`, { optionId: null });
});

test("each yes on a card says what it switches on, in the program's own words, and a moved chat's card leaves the other project alone", async () => {
  const { project, room } = await chatIn("ask");
  await s.post(`/api/rooms/${room}/messages`, { text: "Plan a new page", to: ["planner"] });
  const waits = async () => (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
  for (let tries = 0; tries < 200 && !(await waits()); tries++) await sleep(25);
  const PAGES = [`${s.base}/#${room}`, ...(hasClassic ? [`${s.base}/classic/index.html#${room}`] : [])];
  const read = `({ buttons: [...document.querySelectorAll(".ask .ask-actions button")].map((node) => node.textContent.trim()), whole: [...document.querySelectorAll(".ask .ask-actions button")].every((node) => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= node.closest(".ask").getBoundingClientRect().right) })`;
  const [first, second, long] = JSON.parse(fs.readFileSync(path.join(s.dir, "planner.json"), "utf8")).steps[0].options.slice(1).map((option) => option.name);
  const NAMES = ["Allow once", first, second, long, "Deny"];
  assert.deepEqual([first, second], ["Yes, and use auto mode", "Yes, and bypass permissions"]);
  for (const page of PAGES) assert.deepEqual(await watchPage(page, { open: 3000, read, dir: s.dir }), { buttons: [...NAMES, "Don't ask in this project"], whole: true }, page);
  // Moved while it waits: that button would now set the other project, and leave this question open.
  const other = (await s.post("/api/projects", { name: "Another one" })).body.id;
  await s.post(`/api/rooms/${room}`, { project: other });
  assert.equal((await waits()).project, project);
  for (const page of PAGES) assert.deepEqual((await watchPage(page, { open: 3000, read, dir: s.dir })).buttons, NAMES, page);
  await s.post(`/api/asks/${(await waits()).id}`, { optionId: null });
});

test("a card that is open loses the yes for a folder at once when the project comes to ask first, by its setting or by its folder, on the older page too", async () => {
  const waits = async (room) => (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
  const read = `({ before: window.__before, now: [...document.querySelectorAll(".ask .ask-actions button")].map((node) => node.textContent.trim()) })`;
  const folder = path.join(s.dir, "a-folder");
  fs.mkdirSync(folder);
  for (const page of ["/", ...(hasClassic ? ["/classic/index.html"] : [])]) {
    // Set to "Ask first"; and a project where nothing was picked, which asks first once it has a folder of its own.
    for (const [hands, change] of [["edit", { hands: "ask" }], ["", { folder }]]) {
      const { project, room } = await chatIn(hands);
      await s.post(`/api/rooms/${room}/messages`, { text: "Write it", to: ["writer"] });
      for (let tries = 0; tries < 200 && !(await waits(room)); tries++) await sleep(25);
      const flow = steps(
        'window.__before = [...document.querySelectorAll(".ask .ask-actions button")].map((node) => node.textContent.trim())',
        `await fetch("/api/projects/${project}", { method: "POST", headers: { "Content-Type": "application/json" }, body: ${JSON.stringify(JSON.stringify(change))} })`,
      );
      const seen = await watchPage(`${s.base}${page}#${room}`, { first: flow, open: 3600, read, dir: s.dir });
      assert.deepEqual(seen, { before: ["Allow once", "Yes, allow all edits in notes/ during this session", "Deny", "Don't ask in this project"], now: ["Allow once", "Deny", "Don't ask in this project"] }, `${page} ${JSON.stringify(change)}`);
      await s.post(`/api/asks/${(await waits(room)).id}`, { optionId: null });
    }
  }
});

test("the yes to what \"Don't ask\" does is kept by the server: another window switches at once", async () => {
  const { project, room } = await chatIn("ask");
  // Every window of a check starts with nothing of its own saved, like another browser on this Mac.
  const seen = await look(
    room,
    `({ asked: window.__asked, after: ${tidy("#hands-open")} })`,
    steps(
      'document.querySelector("#hands-open").click()',
      '[...document.querySelectorAll("#menu .menu-item")].find((node) => node.textContent.includes("Don\'t ask")).click(); await wait(500)',
      'window.__asked = Boolean(document.querySelector("#confirm")?.open)',
    ),
  );
  assert.deepEqual(seen, { asked: false, after: "Don't ask" });
  assert.equal((await projectNow(project)).hands, "free");
});

test("the first yes says how many questions that wait get theirs, and says so on the older page too", async () => {
  for (const page of hasClassic ? ["/", "/classic/index.html"] : ["/"]) {
    const fresh = await startServer({ agents: (dir) => [fakeAgent("asker", path.join(dir, "asker.jsonl"), { permissions: "ask", asks: "named" })] });
    try {
      const project = (await fresh.post("/api/projects", { name: "Waits" })).body.id;
      await fresh.post(`/api/projects/${project}`, { hands: "ask" });
      const room = (await fresh.post("/api/rooms", { project })).body.id;
      await fresh.post(`/api/rooms/${room}/messages`, { text: "run: ls", to: ["asker"] });
      for (let tries = 0; tries < 200 && !(await fresh.get("/api/state")).body.asks.length; tries++) await sleep(25);
      const seen = await watchPage(`${fresh.base}${page}#${room}`, {
        first: steps('document.querySelector(".ask .ask-free").click(); await wait(600)', 'window.__words = document.querySelector("#confirm")?.textContent || ""', 'document.querySelector("#confirm .confirm-yes").click()'),
        open: 3600,
        read: "window.__words",
        dir: fresh.dir,
      });
      assert.match(seen, page === "/" ? /The question that is waiting right now gets its yes too/ : /What is waiting right now gets its yes too/, page);
      assert.match(seen, /A Studio job that costs credits still asks/, page);
      assert.equal((await fresh.get("/api/state")).body.projects.find((one) => one.id === project).hands, "free", page);
    } finally {
      await fresh.stop();
    }
  }
});
