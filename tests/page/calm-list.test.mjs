// The list on the left and the small print: calm and in plain words.
// The agents sit in one row of faces. Counters, switches and what an answer says about itself
// use the same typeface as everything else; the fixed-width one is for paths and code only.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, root } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  const signedIn = { signInCheck: { command: "echo signed-in", ok: "signed-in" } }; // without it nobody can tell, and they are "installed"
  s = await startServer({
    agents: (dir) => [
      ...["codex", "claude", "grok"].map((id) => ({ ...fakeAgent(id, path.join(dir, `${id}.jsonl`), { models: "option" }), ...signedIn })),
      { ...fakeAgent("slow", path.join(dir, "slow.jsonl"), { waitMs: 9000 }), ...signedIn }, // takes its time, so it can be seen at work
    ],
  });
});

after(async () => {
  await s?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const FACES = `{
  faces: [...document.querySelectorAll(".face")].map((face) => ({ says: face.title, label: face.getAttribute("aria-label"), dot: face.querySelector(".presence")?.className.replace("presence ", "") || "" })),
  lines: new Set([...document.querySelectorAll(".face")].map((face) => Math.round(face.getBoundingClientRect().top))).size,
  count: document.querySelector(".buddies-head small").textContent,
  chip: [...document.querySelectorAll("#crew-chip .crew-txt")].map((n) => n.textContent).join(" ").replace(/\\s+/g, " ").trim(),
}`;
const page = async (read, { flow = "", room, wait, route = "/" } = {}) => watchPage(`${s.base}${route}#${room || (await s.newRoom())}`, { first: flow, open: wait ?? (flow ? 1500 : 400), read, dir: s.dir });

test("the agents sit in one row of faces; each says its name and what it is doing, to the eye and to a screen reader", async () => {
  const list = await page(FACES);
  assert.deepEqual(list.faces, [
    { says: "Codex: Ready", label: "Codex: Ready", dot: "is-online" },
    { says: "Claude: Ready", label: "Claude: Ready", dot: "is-online" },
    { says: "Grok: Ready", label: "Grok: Ready", dot: "is-online" },
    { says: "Slow: Ready", label: "Slow: Ready", dot: "is-online" },
  ]);
  assert.equal(list.lines, 1, "all faces on one line");
  assert.equal(list.count, "4 of 4 ready");
});

test("a click on a face picks that agent in One, and ticks it in Compare; a second click lets it go", async () => {
  const grok = '[...document.querySelectorAll(".face")].find((face) => face.title.startsWith("Grok")).click()';
  const oneRoom = await s.newRoom();
  await s.post(`/api/rooms/${oneRoom}`, { one: true, to: ["codex"] });
  const pickedOne = await page(FACES, { room: oneRoom, flow: steps(grok) });
  assert.match(pickedOne.chip, /^Grok\b/, `Grok is picked in One (${pickedOne.chip})`);
  const cmpRoom = await s.newRoom();
  await s.post(`/api/rooms/${cmpRoom}`, { one: false, to: ["codex"] });
  const once = await page(FACES, { room: cmpRoom, flow: steps(grok) });
  assert.ok(once.chip.includes("Grok"), `Grok is ticked (${once.chip})`);
  const cmpRoom2 = await s.newRoom();
  await s.post(`/api/rooms/${cmpRoom2}`, { one: false, to: ["codex"] });
  const twice = await page(FACES, { room: cmpRoom2, flow: steps(grok, grok) });
  assert.ok(!twice.chip.includes("Grok"), `Grok is let go again (${twice.chip})`);
});

test("a face shows when its agent is at work, and says in which chat", async () => {
  const busy = await s.newRoom();
  await s.post(`/api/rooms/${busy}/messages`, { text: "Take your time with this one.", to: ["slow"] });
  await sleep(300);
  const name = (await s.get("/api/state")).body.rooms.find((room) => room.id === busy).name;
  const list = await page(FACES);
  assert.deepEqual(list.faces.at(-1), { says: `Slow: Working in ${name}`, label: `Slow: Working in ${name}`, dot: "is-busy" });
});

// The old page (web/classic) is not part of every copy of the app. Where it is absent, the few checks that open
// it are skipped and the rest runs.
const hasClassic = fs.existsSync(path.join(root, "web/classic/index.html"));
const NO_CLASSIC = !hasClassic && "the old page is not part of this copy of the app";
const classic = { route: "/classic/index.html" };

test("in Classic the switches read in plain words, with the Shortcuts list next to them", { skip: NO_CLASSIC }, async () => {
  const foot = await page(`[...document.querySelectorAll(".toggles > *")].map((item) => item.textContent.trim())`, classic);
  assert.deepEqual(foot, ["Theme: Auto", "Text: M", "Alerts: Off", "Glass: Regular", "Shortcuts", "Workbench ↗"]);
});

test("in Classic the switches sit in two tidy columns", { skip: NO_CLASSIC }, async () => {
  const grid = await page(`(() => {
    const boxes = [...document.querySelectorAll(".toggles > *")].map((item) => item.getBoundingClientRect());
    return { columns: new Set(boxes.map((box) => Math.round(box.left))).size, rows: new Set(boxes.map((box) => Math.round(box.top))).size };
  })()`, classic);
  assert.deepEqual(grid, { columns: 2, rows: 3 });
});

const general = steps('document.querySelector("#settings-open").click()', 'document.querySelector("#settings-general").click()');

test("General shows a label and right-aligned control for each preference, with Shortcuts nearby", async () => {
  const seen = await page(`(() => {
    const sheet = document.querySelector("#settings-sheet[open]");
    const rows = [...sheet.querySelectorAll(".set-row")].filter(row => row.querySelector("[role=radiogroup], [role=switch]"));
    const controls = rows.map(row => row.lastElementChild.getBoundingClientRect());
    const labels = rows.map(row => row.querySelector("b").getBoundingClientRect());
    const shortcuts = sheet.querySelector("#keys-open");
    return {
      choices: rows.map(row => [row.querySelector("b").textContent,
        row.querySelector("[role=radio][aria-checked=true]")?.textContent ?? row.lastElementChild.getAttribute("aria-checked")]),
      aligned: new Set(controls.map(rect => Math.round(rect.right))).size === 1 &&
        new Set(labels.map(rect => Math.round(rect.left))).size === 1,
      separate: controls.every((rect, i) => rect.width > 0 && labels[i].right < rect.left && (!i || controls[i - 1].bottom <= rect.top)),
      shortcuts: shortcuts.getClientRects().length && shortcuts.textContent.trim()
    };
  })()`, { flow: general });
  assert.deepEqual(seen, {
    choices: [["Theme", "Auto"], ["Text size", "M"], ["Glass", "Regular"], ["Alerts", "false"]],
    aligned: true, separate: true, shortcuts: "Shortcuts"
  });
});

test("counters, switches, the time on your message and what an answer says about itself use the same typeface as everything else", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const type = await page(
    `(() => {
      const face = (query) => getComputedStyle(document.querySelector(query)).fontFamily;
      const parts = [...document.querySelectorAll(".strip-meta.is-done > *")];
      return {
        body: face("body"),
        small: [".buddies-head small", "#settings-sheet[open] #memory-open .settings-row-left", "#settings-sheet[open] .set-seg [role=radio][aria-checked=true]", ".you-head time", ".strip-meta"].map(face),
        between: parts.slice(1).map((part) => getComputedStyle(part, "::before").content),
        says: parts.map((part) => part.textContent),
      };
    })()`,
    { room, flow: general },
  );
  assert.deepEqual(type.small, [type.body, type.body, type.body, type.body, type.body], "none of them is in the fixed-width typeface");
  assert.equal(type.says[0], "Big 2", "the answer names its model first");
  assert.ok(type.between.length >= 2 && type.between.every((mark) => mark === '"·"'), `a dot sits between the parts (${type.between})`);
});

test("the small print in the panels and on pictures and files uses it too: a saved note, an agent's state, a size", async () => {
  // Three are read where they live: the brief panel, the Agents panel, the list that opens when you type @.
  // A picture's size and a file's size need a picture and a file, so those two are read from a
  // stand-in built with the same class names the page uses.
  const keep = (name, query) => `window.seen = { ...window.seen, ${name}: getComputedStyle(document.querySelector(${JSON.stringify(query)})).fontFamily }`;
  const type = await page(
    `(() => {
      const standIn = (html, query) => { const box = document.createElement("div"); box.innerHTML = html; document.body.append(box); const family = getComputedStyle(box.querySelector(query)).fontFamily; box.remove(); return family; };
      return {
        body: getComputedStyle(document.body).fontFamily,
        ...window.seen,
        pictureSize: standIn('<span class="viewer-size">1200 × 800, 240 KB</span>', ".viewer-size"),
        fileSize: standIn('<span class="chip-file"><small>12 KB</small></span>', "small"),
      };
    })()`,
    {
      flow: steps(
        'document.querySelector("#crumb-project").click()',
        keep("saved", ".saved"),
        'document.querySelector("#buddies .buddies-head").click()',
        keep("agentState", "#settings-sheet[open] .agent-state"),
        'document.querySelector("#settings-close").click()',
        'const box = document.querySelector("#input"); box.focus(); box.value = "@"; box.setSelectionRange(1, 1); box.dispatchEvent(new Event("input", { bubbles: true }))',
        keep("suggestion", ".suggest small"),
      ),
      wait: 3800,
    },
  );
  const { body, ...small } = type;
  assert.deepEqual(small, { saved: body, agentState: body, suggestion: body, pictureSize: body, fileSize: body });
});
