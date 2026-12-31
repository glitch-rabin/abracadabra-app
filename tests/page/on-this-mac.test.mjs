// Agents wear the icon of their own app, the Agents panel says what else is on this Mac, and every agent's
// models are in one list.
// - An agent whose app is installed shows that app's icon wherever its face is: the list, its key, its answer,
//   the Agents panel. One without an app keeps the plain figure in its colour.
// - "Also on this Mac": the programs and apps the app knows by name and found by itself, with one plain line
//   each on why they cannot answer here.
// - "Models": each agent's own list of models, read from its program, all in one place. One box finds a model
//   in all of them; a click makes that agent answer with it.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents and a stand-in Applications folder: what is installed for real plays no part.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;
let models;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A stand-in app: a folder that the Mac takes for an app. */
function app(folder, name) {
  const contents = path.join(folder, `${name}.app`, "Contents");
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
}

/** A stand-in program on the path. */
function program(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
}

before(async () => {
  needsTheTool();
  models = await fakeModelServer(["tiny", "wide"]);
  s = await startServer({
    agents: (dir) => [
      fakeAgent("grok", path.join(dir, "grok.jsonl"), { color: "#3b82f6" }), // no Grok app here: the plain figure. It offers no choice of model.
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option" }), // wears the icon of the ChatGPT app; two models
      fakeAgent("hermes", path.join(dir, "hermes.jsonl"), { models: "own" }), // no app; two models, listed its own way
      { id: "local", name: "Local", kind: "openai", baseUrl: models.baseUrl, model: "tiny" }, // a model server: two models
      fakeAgent("claude", path.join(dir, "claude.jsonl"), { models: "option" }), // last: once it has its icon, every app has been looked at
    ],
    prepare: ({ apps, bin }) => {
      app(apps, "Claude");
      app(apps, "ChatGPT");
      app(apps, "Antigravity");
      app(apps, "Perplexity");
      program(bin, "claude");
      program(bin, "droid");
    },
  });
  // The icons are read from the apps once the server is up: wait until the last agent has its own.
  for (let tries = 0; tries < 400; tries++) {
    const { body } = await s.get("/api/state");
    if (body.agents.find((agent) => agent.id === "claude").icon) break;
    await sleep(50);
  }
});

after(async () => {
  await s?.stop();
  models?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const page = async (read, { flow = "", room, wait, size } = {}) => watchPage(`${s.base}/#${room || (await s.newRoom())}`, { first: flow, open: wait ?? (flow ? 1800 : 600), read, dir: s.dir, size });
const openAgents = 'document.querySelector(".buddies-head").click()';

/** What a face shows: "icon" (the app's own, and it loaded), "mark" (the maker's mark that comes with abracadabra) or "figure" (the plain drawn one). */
const FACE = `(node) => { const img = node?.querySelector("img"); return !node ? "none" : img ? (img.complete && img.naturalWidth > 0 ? (img.src.includes("/icons/agents/") ? "mark" : "icon") : "broken") : node.querySelector("svg") ? "figure" : "empty"; }`;

test("in the list, an agent whose app is on this Mac wears that app's icon, a known program without one its maker's mark, and any other the plain figure", async () => {
  const faces = await page(`(() => { const face = ${FACE}; return Object.fromEntries([...document.querySelectorAll(".face")].map((node) => [node.title.split(":")[0], face(node.querySelector(".buddy"))])); })()`);
  assert.deepEqual(faces, { Grok: "mark", Codex: "icon", Hermes: "mark", Local: "figure", Claude: "icon" });
});

test("the icon is the same wherever the agent's face is: in the chip, on its answer and in the Agents panel", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { one: false, to: ["claude", "grok"] });
  await s.post(`/api/rooms/${room}/messages`, { text: "One line on pricing.", to: ["claude", "grok"] });
  await s.answerFrom(room, "claude");
  await s.answerFrom(room, "grok");
  const seen = await page(
    `(() => {
      const face = ${FACE};
      const by = (query, nameIn, name) => face([...document.querySelectorAll(query)].find((node) => (node.querySelector(nameIn) || node).textContent.trim().startsWith(name))?.querySelector(".buddy"));
      return {
        chip: {
          Claude: face(document.querySelector('#crew-chip [data-agent="claude"]')),
          Grok: face(document.querySelector('#crew-chip [data-agent="grok"]')),
          claudeIcon: Boolean(document.querySelector('#crew-chip [data-agent="claude"] .buddy-icon')),
        },
        answer: { Claude: by("#thread .take", ".strip-name", "Claude"), Grok: by("#thread .take", ".strip-name", "Grok") },
        panel: { Claude: by("#settings-sheet[open] #settings-content .agent-card", ".agent-name", "Claude"), Grok: by("#settings-sheet[open] #settings-content .agent-card", ".agent-name", "Grok") },
      };
    })()`,
    { room, flow: steps(openAgents) },
  );
  assert.deepEqual(seen, { chip: { Claude: "icon", Grok: "mark", claudeIcon: true }, answer: { Claude: "icon", Grok: "mark" }, panel: { Claude: "icon", Grok: "mark" } });
});

test("the icon fills its face: no clear rim around it, its own rounded shape, and no coloured ball behind it", async () => {
  // Measured in the page a moment after it opened, and read at the end.
  const measure = `setTimeout(() => {
    const buddy = [...document.querySelectorAll(".face")].find((node) => node.title.startsWith("Claude")).querySelector(".buddy");
    const img = buddy.querySelector("img");
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    const pen = canvas.getContext("2d");
    pen.drawImage(img, 0, 0);
    const alpha = (x, y) => pen.getImageData(Math.round(x * (canvas.width - 1)), Math.round(y * (canvas.height - 1)), 1, 1).data[3];
    const box = buddy.getBoundingClientRect(), inner = img.getBoundingClientRect();
    window.__icon = {
      square: img.naturalWidth === img.naturalHeight && img.naturalWidth >= 96,
      // The middle of each side is solid right up to the edge of the picture, and the corner is clear.
      sides: [alpha(0.03, 0.5), alpha(0.97, 0.5), alpha(0.5, 0.03), alpha(0.5, 0.97)].map((value) => value > 200),
      corner: alpha(0, 0) < 30,
      fills: Math.abs(inner.width - box.width) < 0.6 && Math.abs(inner.height - box.height) < 0.6,
      ball: getComputedStyle(buddy).backgroundImage,
    };
  }, 700); "started"`;
  const icon = await page("window.__icon", { flow: measure, wait: 1500 });
  assert.deepEqual(icon, { square: true, sides: [true, true, true, true], corner: true, fills: true, ball: "none" });
});

test("an agent that cannot answer right now shows its icon greyed out", async () => {
  const off = await startServer({
    agents: () => [{ id: "claude", name: "Claude", kind: "acp", command: "no-such-program-here" }],
    prepare: ({ apps }) => app(apps, "Claude"),
  });
  try {
    for (let tries = 0; tries < 400 && !(await off.get("/api/state")).body.agents[0].icon; tries++) await sleep(50);
    const face = await watchPage(`${off.base}/`, {
      open: 700,
      dir: off.dir,
      read: `(() => { const buddy = document.querySelector(".face .buddy"); const style = getComputedStyle(buddy.querySelector("img") || buddy); return { shows: (${FACE})(buddy), off: buddy.classList.contains("is-off"), grey: style.filter.includes("grayscale"), faint: Number(style.opacity) < 0.8 }; })()`,
    });
    assert.deepEqual(face, { shows: "icon", off: true, grey: true, faint: true });
  } finally {
    await off.stop();
  }
});

const ALSO = `(() => {
  const face = ${FACE};
  const part = document.querySelector("#settings-sheet[open] #settings-content .on-mac");
  return {
    title: part?.querySelector("h3")?.textContent.trim() || "",
    rows: [...(part?.querySelectorAll(".found") || [])].map((row) => ({ name: row.querySelector(".found-name b")?.textContent.trim(), by: row.querySelector(".found-name small")?.textContent.trim() || "", face: face(row.querySelector(".buddy")), note: row.querySelector(".found-note")?.textContent.trim() })),
    missing: part?.querySelector(".found-missing")?.textContent.trim() || "",
  };
})()`;

test("the Agents panel says what else it found on this Mac, each with its icon and one plain line on why it cannot answer here", async () => {
  const also = await page(ALSO, { flow: steps(openAgents) });
  assert.equal(also.title, "Also on this Mac");
  assert.deepEqual(also.rows, [
    { name: "Antigravity", by: "Google", face: "icon", note: "Only the app is here. Antigravity's command-line agent was not found on this Mac, so it cannot answer here." },
    { name: "Droid", by: "Factory", face: "figure", note: "It is here, but it speaks its own language to other programs. Not supported here yet." },
    { name: "Perplexity", by: "", face: "icon", note: "A chat app. Other programs cannot drive it, so it cannot answer here." },
  ]);
  // The programs that already answer here are the agents above: they are not listed twice.
  assert.ok(!also.rows.some((row) => ["Claude", "Codex", "ChatGPT"].includes(row.name)));
  assert.equal(also.missing, "It also knows Gemini, OpenCode, Cursor, Ollama and LM Studio. They are not on this Mac.");
});

test("an app that is installed while abracadabra is open is noticed the next time the Agents panel opens, and its agent gets the icon", async () => {
  const grokFace = `(${FACE})([...document.querySelectorAll(".face")].find((node) => node.title.startsWith("Grok")).querySelector(".buddy"))`;
  app(path.join(s.userHome, "Applications"), "Grok");
  try {
    const seen = await page(`({ before: window.__before, after: ${grokFace} })`, { flow: steps(`window.__before = ${grokFace}`, openAgents, "await wait(2500)"), wait: 4500 });
    assert.deepEqual(seen, { before: "mark", after: "icon" });
  } finally {
    fs.renameSync(path.join(s.userHome, "Applications", "Grok.app"), path.join(s.dir, "Grok-gone.app"));
    await s.get("/api/on-this-mac"); // it is gone again: the next checks start as before
    for (let tries = 0; tries < 200 && (await s.get("/api/state")).body.agents.find((agent) => agent.id === "grok").icon; tries++) await sleep(50);
  }
});

test("Settings opens on Agents beside Connections, with no Model or Effort picker", async () => {
  const seen = await page(`(() => {
    const sheet = document.querySelector("#settings-sheet[open]");
    const sections = [...sheet.querySelectorAll("#settings-agents, #settings-connections")]
      .filter(t => t.getClientRects().length).map(t => [t.textContent.trim(), t.getAttribute("aria-current")]);
    const cards = [...sheet.querySelectorAll("#settings-content .agent-card")];
    const buttons = cards.flatMap(card => [...card.querySelectorAll("button")].map(b => b.textContent.trim()));
    return { sections, cards: cards.length, buttons };
  })()`, { flow: steps(openAgents) });
  assert.deepEqual(seen.sections, [["Agents", "true"], ["Connections", "false"]]);
  assert.equal(seen.cards, 5);
  assert.deepEqual(seen.buttons.filter((b) => /^(Model|Effort|Pick a model|Big 2|Small 1|Low|Medium|High)/.test(b)), []);
});
