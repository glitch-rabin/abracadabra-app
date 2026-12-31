// A new machine opens on a welcome: connect one agent, pick your parts, pick where your work is. Until a part is
// switched on, nothing of it shows: no tab, no Settings row. A machine that already has chats sees none of this.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
// It needs the Mac test tool: `npm run test:mac` builds it (build/shell-tests).
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { watchPage, watchWindow, needsTheTool } from "./window.mjs";

let fresh; // a new machine: no part chosen yet
let old; // a machine as it was before parts existed: everything on
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-welcome-"));

const agents = (folder) => [
  { ...fakeAgent("claude", path.join(folder, "claude.jsonl")), signInCheck: { command: "echo signed-in", ok: "signed-in" } }, // ready
  { ...fakeAgent("codex", path.join(folder, "codex.jsonl")), signIn: "true", signInCheck: { command: "false", ok: "never" } }, // here, not signed in
  { id: "grok", name: "Grok", kind: "acp", command: "no-such-program-here" }, // not on this machine
  { id: "packed", name: "Packed", kind: "acp", command: "node_modules/.bin/no-such-adapter" }, // comes with the app's packages, and they are not installed
];

before(async () => {
  needsTheTool();
  fresh = await startServer({ agents, env: { ABRACADABRA_PARTS: "" } });
  old = await startServer({ agents });
});
after(async () => {
  await fresh?.stop();
  await old?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

// Steps run one after the other in the page while the window stays open; the check reads when they are over.
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.join(" ")} })(); "started"`;
const wait = (ms) => `await wait(${ms});`;
const press = (query) => `document.querySelector(${JSON.stringify(query)}).click();`;
const LOADED = 1500; // the page has loaded and drawn by then
// What the page shows right now, in a form a check can read.
const SEEN = `({
  welcome: Boolean(document.querySelector("#welcome") && !document.querySelector("#welcome").hidden),
  heading: document.querySelector("#welcome h1")?.textContent || "",
  step: document.querySelector("#welcome")?.dataset.step || "",
  inert: document.querySelector("#app").inert,
  tabs: [...document.querySelectorAll("#side-tabs [data-nav]")].filter((tab) => getComputedStyle(tab).display !== "none").map((tab) => tab.dataset.nav),
  rows: [...document.querySelectorAll("#welcome .welcome-agent")].map((row) => row.dataset.agent + ":" + row.dataset.state),
  says: Object.fromEntries([...document.querySelectorAll("#welcome .welcome-agent")].map((row) => [row.dataset.agent, row.querySelector(".welcome-agent-text span")?.textContent || ""])),
  go: document.querySelector("#welcome .welcome-go")?.textContent || "",
  goOff: Boolean(document.querySelector("#welcome .welcome-go")?.disabled),
  parts: [...document.querySelectorAll("#welcome .welcome-part")].map((row) => row.dataset.part + ":" + row.querySelector("[role=switch]").getAttribute("aria-checked")),
  settingsRows: [...document.querySelectorAll(".settings-nav-item")].filter((row) => !row.hidden && getComputedStyle(row).display !== "none").map((row) => row.dataset.section),
})`;

test("a new machine opens on the welcome, and its first step is one job: connect one agent", async () => {
  const seen = await watchPage(fresh.base, { open: LOADED, read: SEEN, dir });
  assert.equal(seen.welcome, true);
  assert.equal(seen.step, "agents");
  assert.equal(seen.heading, "Connect one agent");
  assert.equal(seen.inert, true, "the workspace behind the welcome cannot be used yet");
  // Ready first, then the one that needs a sign-in, then the one that is not here.
  assert.deepEqual(seen.rows, ["claude:ready", "codex:sign-in", "grok:missing", "packed:missing"]);
  // A missing program is only named; one that comes with the app's packages says the one step that brings it.
  assert.equal(seen.says.grok, "Its program is not on this Mac. Add it later, any time.");
  assert.equal(seen.says.packed, `It comes with the app's packages, and they are not installed yet. Run "npm install" in the app's folder, then check again.`);
  assert.equal(seen.goOff, false, "one ready agent is enough to go on");
  assert.match(seen.go, /Continue/);
});

// The look a new machine starts with, and what the window remembers of it.
const LOOKS = `({ wallpaper: document.documentElement.dataset.wallpaper || "", theme: document.documentElement.dataset.theme || "", drawn: /([a-z]+)\\.webp/.exec(getComputedStyle(document.querySelector("#wallpaper-layer")).backgroundImage)?.[1] || "", covered: getComputedStyle(document.querySelector("#welcome") || document.body).backgroundColor, saved: JSON.parse(localStorage.getItem("abracadabra.prefs") || "{}").wallpaper || "" })`;

test("a new machine starts with a picture behind the glass, not on plain black, and the welcome lets it show", async () => {
  const seen = await watchPage(fresh.base, { open: LOADED, read: LOOKS, dir });
  assert.deepEqual(seen, { wallpaper: "dusk", theme: "dark", drawn: "dusk", covered: "rgba(0, 0, 0, 0)", saved: "dusk" });
});

test("the name is drawn as the wordmark, and stays readable as a word; a name of your own is set in the app's type", async () => {
  const NAME = `(() => { const n = document.querySelector("#brand-name"), w = document.querySelector("#welcome .welcome-brand strong"); return { side: n.textContent, drawn: n.classList.contains("wordmark"), welcome: w?.textContent || "", welcomeDrawn: Boolean(w?.classList.contains("wordmark")) }; })()`;
  const named = await startServer({ agents, config: { name: "abracadabra" }, env: { ABRACADABRA_PARTS: "" } });
  try {
    assert.deepEqual(await watchPage(named.base, { open: LOADED, read: NAME, dir }), { side: "abracadabra", drawn: true, welcome: "abracadabra", welcomeDrawn: true });
    assert.equal((await fetch(`${named.base}/wordmark.svg`, { headers: named.headers || {} })).headers.get("content-type"), "image/svg+xml");
  } finally {
    await named.stop();
  }
  assert.deepEqual(await watchPage(fresh.base, { open: LOADED, read: NAME, dir }), { side: "check", drawn: false, welcome: "check", welcomeDrawn: false });
});

test("a look somebody picked before is kept: the welcome only fills in what was never chosen", async () => {
  const first = `localStorage.setItem("abracadabra.prefs", JSON.stringify({ wallpaper: "none", theme: "light" })); if (!sessionStorage.getItem("picked")) { sessionStorage.setItem("picked", "1"); location.reload(); }`;
  const seen = await watchPage(fresh.base, { first, open: LOADED + 1000, read: LOOKS, dir });
  assert.equal(seen.wallpaper, "none");
  assert.equal(seen.theme, "light");
});

test("a machine that already has chats keeps the look it had", async () => {
  const seen = await watchPage(old.base, { open: LOADED, read: `({ wallpaper: document.documentElement.dataset.wallpaper || "", theme: document.documentElement.dataset.theme || "" })`, dir });
  assert.deepEqual(seen, { wallpaper: "none", theme: "" });
});

test("the downloaded app gets Claude's program itself: one press, and when that fails it says why and offers it again", async () => {
  // The app's own list names the real packages. The stand-in service on this machine has none of them, so the press fails.
  const service = http.createServer((req, res) => res.writeHead(404).end());
  await new Promise((done) => service.listen(0, "127.0.0.1", done));
  const folder = path.join(dir, "programs");
  const claude = { id: "claude", name: "Claude", kind: "acp", about: "Anthropic's coding agent.", command: "node_modules/.bin/claude-agent-acp" };
  const s = await startServer({ agents: () => [{ id: "grok", name: "Grok", kind: "acp", command: "no-such-program-here" }, claude], env: { ABRACADABRA_PARTS: "", ABRACADABRA_PROGRAMS: folder, ABRACADABRA_PACKAGE_SERVICE: `http://127.0.0.1:${service.address().port}` } });
  const ROW = `(() => { const row = document.querySelector('#welcome [data-agent="claude"]'); return { button: row.querySelector("button")?.textContent, says: row.querySelector(".welcome-agent-text span").textContent }; })()`;
  try {
    const seen = await watchPage(s.base, { first: steps(wait(LOADED), `window.__before = ${ROW};`, press('#welcome [data-agent="claude"] button'), wait(1500), `window.__after = ${ROW};`), open: LOADED + 2500, read: "({ before: window.__before, after: window.__after, first: document.querySelector('#welcome .welcome-agent').dataset.agent })", dir });
    assert.equal(seen.first, "claude", "what one press brings stands above what is not known here");
    assert.deepEqual(seen.before, { button: "Get Claude", says: "Anthropic's coding agent. One click fetches its program from Anthropic. Then you sign in." });
    assert.equal(seen.after.button, "Get Claude");
    assert.match(seen.after.says, /The package service answered 404/);
  } finally {
    await s.stop();
    service.close();
  }
});

test("in the Mac window the welcome leaves the top strip free: a press there moves the window", async () => {
  // The press is a real one, made by the window on the middle of the strip, once the welcome is up.
  const { asked, read } = await watchWindow(fresh.base, { first: steps(wait(LOADED), `window.__strip = Boolean(document.querySelector(".welcome-drag"))`), open: LOADED + 400, read: "window.__strip", press: "640,20", dir });
  assert.equal(read, true);
  assert.deepEqual(asked, ["move"]);
});

test("with every part off, only the Inbox and Chats show, and Settings lists no part's own section", async () => {
  const seen = await watchPage(fresh.base, { open: LOADED, read: SEEN, dir });
  assert.deepEqual(seen.tabs, ["inbox", "chats"]);
  for (const gone of ["tools", "phone", "connections"]) assert.ok(!seen.settingsRows.includes(gone), `${gone} is not listed`);
  assert.ok(seen.settingsRows.includes("parts"), "Settings has a Parts section");
  assert.ok(seen.settingsRows.includes("agents"));
});

test("step by step: pick a part, say where your work is, and the workspace opens with that part in it", async () => {
  const first = steps(
    wait(LOADED),
    press("#welcome .welcome-go"), // agents -> parts
    wait(300),
    `window.__parts = ${SEEN};`,
    press('#welcome .welcome-part[data-part="studio"] [role=switch]'),
    wait(600),
    `window.__picked = ${SEEN};`,
    press("#welcome .welcome-go"), // parts -> look
    wait(300),
    `window.__look = { ...${SEEN}, tiles: document.querySelectorAll("#welcome .wp-swatch").length, on: document.querySelector("#welcome .wp-swatch[aria-pressed=true]")?.textContent };`,
    press("#welcome .wp-swatch.is-kyoto"),
    wait(100),
    press("#welcome .welcome-look [role=radio]:nth-child(2)"), // light
    wait(100),
    `window.__mine = { ...${LOOKS}, on: document.querySelector("#welcome .wp-swatch[aria-pressed=true]")?.textContent };`,
    press("#welcome .welcome-go"), // look -> project
    wait(300),
    `window.__project = ${SEEN};`,
    press('#welcome .welcome-choice:nth-child(2)'), // just chat for now
    wait(200),
    press("#welcome .welcome-go"), // start
    wait(900),
    `window.__end = { ...${SEEN}, focus: document.activeElement?.id || "", mode: document.querySelector(".crew-mode[aria-checked=true]")?.dataset.mode || "", placeholder: document.querySelector("#input")?.placeholder || "" };`,
  );
  const seen = await watchPage(fresh.base, { first, open: LOADED + 4100, read: `({ look: window.__look, mine: window.__mine, parts: window.__parts, picked: window.__picked, project: window.__project, end: window.__end, focus: window.__end?.focus })`, dir });
  assert.equal(seen.parts.step, "parts");
  assert.equal(seen.parts.heading, "Pick your parts");
  assert.equal(seen.parts.parts.length, 8);
  assert.ok(seen.parts.parts.every((part) => part.endsWith(":false")), "nothing is on until you pick it");
  assert.ok(seen.picked.parts.includes("studio:true"));
  assert.deepEqual([seen.look.step, seen.look.heading, seen.look.on], ["look", "Make it yours", "Dusk Horizon"]);
  assert.ok(seen.look.tiles >= 10, "every wallpaper of the app can be picked here");
  assert.deepEqual(seen.mine, { wallpaper: "kyoto", theme: "light", drawn: "kyoto", covered: "rgba(0, 0, 0, 0)", saved: "kyoto", on: "Kyoto Mist" }, "a pick shows behind the welcome at once, and is kept");
  assert.equal(seen.project.step, "project");
  assert.equal(seen.project.heading, "Where is your work?");
  // The welcome is over: the workspace is yours, with the part you picked.
  assert.equal(seen.end.welcome, false);
  assert.equal(seen.end.inert, false);
  assert.deepEqual(seen.end.tabs, ["inbox", "chats", "studio"]);
  assert.equal(seen.focus, "input", "the prompt box is ready for the first ask");
  // The first chat asks one agent, and one that is ready: not a comparison with nobody picked.
  assert.equal(seen.end.mode, "one");
  assert.equal(seen.end.placeholder, "Ask Claude");
  const state = (await fresh.get("/api/state")).body;
  assert.equal(state.welcomed, true);
  assert.deepEqual(state.parts.filter((part) => part.on).map((part) => part.id), ["studio"]);
  // And it stays over: the next start of the page shows the workspace.
  const again = await watchPage(fresh.base, { open: LOADED, read: SEEN, dir });
  assert.equal(again.welcome, false);
});

test("the Parts section in Settings switches a part, and the tab comes and goes with it", async () => {
  const first = steps(wait(LOADED), press('#parts-list .welcome-part[data-part="socials"] [role=switch]'), wait(700));
  const seen = await watchPage(`${fresh.base}/?settings=parts`, { first, open: LOADED + 1200, read: `({ tabs: ${SEEN}.tabs, rows: [...document.querySelectorAll("#parts-list .welcome-part")].length })`, dir });
  assert.equal(seen.rows, 8);
  assert.ok(seen.tabs.includes("socials"));
  await fresh.post("/api/parts", { id: "socials", on: false });
});

test("with the Team inbox off, the Inbox is the plain list of what needs you, not the project inbox with its sources", async () => {
  const first = steps(wait(LOADED), press('#side-tabs [data-nav="inbox"]'), wait(900));
  const seen = await watchPage(fresh.base, {
    first,
    open: LOADED + 1400,
    read: `({ list: document.querySelector("#tree")?.innerText || "", projectInbox: !document.querySelector("#workbench").hidden, chat: !document.querySelector("#stage").hidden })`,
    dir,
  });
  assert.match(seen.list, /What needs you arrives here/);
  assert.equal(seen.projectInbox, false);
  assert.equal(seen.chat, true, "the chat stays beside the list");
});

test("a machine that already had everything sees no welcome, and every tab as before", async () => {
  const seen = await watchPage(old.base, { open: LOADED, read: SEEN, dir });
  assert.equal(seen.welcome, false);
  assert.equal(seen.inert, false);
  for (const tab of ["inbox", "chats", "studio", "socials"]) assert.ok(seen.tabs.includes(tab), `${tab} shows`);
  for (const row of ["tools", "phone", "connections", "parts"]) assert.ok(seen.settingsRows.includes(row), `${row} is listed`);
});

// ---------------------------------------------------------------- readiness
test("nobody ready: the first step offers both ways on, looking again and going on without", async () => {
  const nobody = await startServer({ agents: () => [{ id: "grok", name: "Grok", kind: "acp", command: "no-such-program-here" }], env: { ABRACADABRA_PARTS: "" } });
  try {
    const seen = await watchPage(nobody.base, { open: LOADED, read: `({ again: document.querySelector(".welcome-again")?.textContent || "", without: document.querySelector(".welcome-without")?.textContent || "", goOff: document.querySelector(".welcome-go").disabled })`, dir });
    assert.deepEqual(seen, { again: "Check again", without: "Go on without an agent", goOff: true });
  } finally {
    await nobody.stop();
  }
});

test("a program that cannot say whether it is signed in is shown as installed, after the ones that are ready", async () => {
  const mixed = await startServer({
    agents: (folder) => [
      fakeAgent("hermes", path.join(folder, "hermes.jsonl")), // no check of its own
      { ...fakeAgent("claude", path.join(folder, "claude.jsonl")), signInCheck: { command: "echo signed-in", ok: "signed-in" } },
    ],
    env: { ABRACADABRA_PARTS: "" },
  });
  try {
    const seen = await watchPage(mixed.base, { open: LOADED, read: `({ ...${SEEN}, state: document.querySelector('[data-agent="hermes"] .welcome-state')?.textContent || "" })`, dir });
    assert.deepEqual(seen.rows, ["claude:ready", "hermes:installed"]);
    assert.equal(seen.state, "Installed");
    assert.match(seen.says.hermes, /does not say here whether it is signed in/);
    assert.equal(seen.go, "Continue with Claude", "installed-only programs do not inflate the ready count");
  } finally {
    await mixed.stop();
  }
});

test("news that came between loading and listening is not lost: an agent that turned ready shows as ready", async () => {
  // The page is served by a server that holds back the stream of news until its agents have changed.
  const late = await startServer({ agents: (folder) => [fakeAgent("claude", path.join(folder, "claude.jsonl"))], env: { ABRACADABRA_PARTS: "" } });
  const http = await import("node:http");
  const front = http.createServer(async (req, res) => {
    const said = await fetch(late.base + req.url);
    if (req.url === "/api/state") {
      // How things stood a moment ago: still checking, and one thing told since.
      const state = await said.json();
      state.told -= front.stale ? 0 : 1;
      if (!front.stale) state.agents[0].status = "checking";
      front.stale = true;
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(state));
    }
    res.writeHead(said.status, { "Content-Type": said.headers.get("content-type") });
    if (req.url !== "/api/events") return res.end(Buffer.from(await said.arrayBuffer()));
    try {
      for await (const chunk of said.body) res.write(chunk);
    } catch {
      // the server behind it is gone: the check is over
    }
  });
  await new Promise((done) => front.listen(0, "127.0.0.1", done));
  try {
    const seen = await watchPage(`http://127.0.0.1:${front.address().port}/`, { open: LOADED, read: SEEN, dir });
    assert.deepEqual(seen.rows, ["claude:installed"], "not checking for ever");
  } finally {
    front.closeAllConnections();
    front.close();
    await late.stop();
  }
});

test("parts that were chosen and could not be read: the page says that they are off, and where to switch them on", async () => {
  const lost = await startServer({ agents, env: { ABRACADABRA_PARTS: "" } });
  try {
    await lost.post("/api/welcome", {});
    const room = await lost.newRoom();
    await lost.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["claude"] });
    await lost.answerFrom(room, "claude");
    fs.writeFileSync(path.join(lost.home, "parts.json"), "{ nope");
    await lost.restart();
    const seen = await watchPage(`${lost.base}/?settings=parts`, { open: LOADED + 500, read: `({ flash: document.querySelector("#flash")?.textContent || "", note: document.querySelector(".parts-lost")?.textContent || "" })`, dir });
    assert.match(seen.flash, /could not be read, so all of them are off/);
    assert.match(seen.note, /Switch on the ones you use/);
  } finally {
    await lost.stop();
  }
});

