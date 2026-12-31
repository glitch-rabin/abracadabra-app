// The box "Claude needs a sign-in first" in a chat, in the real page. It used to stay as it was after a good
// sign-in, so it looked as if the app kept asking. Now it follows the agent:
// - not signed in: the one step, with the yellow button;
// - while you say yes in the browser: it says that it waits;
// - signed in: it says so, and one click asks the same question again;
// - answered: the box is gone. An older one whose question never got its answer is one quiet line, with no button.
// The agent's program is a stand-in whose sign-in is a file. Nothing is opened and nobody signs in.
// SHOTS_DIR=<folder> keeps the pictures the hidden window takes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent, root } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-sign-in-note-"));
const signed = path.join(dir, "signed-in");
fs.writeFileSync(path.join(dir, "stand-in-state.mjs"), `#!/usr/bin/env node\nimport fs from "node:fs";\nprocess.stdout.write(fs.existsSync(${JSON.stringify(signed)}) ? "signed in" : "not signed in");\n`, { mode: 0o700 });
const signIn = (yes) => (yes ? fs.writeFileSync(signed, "") : fs.rmSync(signed, { force: true }));
let s;

before(async () => {
  needsTheTool();
  const env = { PATH: [dir, path.dirname(process.execPath), process.env.PATH].join(path.delimiter) };
  s = await startServer({
    env,
    prepare({ dir }) {
      // The private page can replay states too brief to catch with a wall-clock delay.
      const web = env.ABRACADABRA_WEB_DIR = path.join(dir, "sign-in-web");
      fs.cpSync(path.join(root, "web"), web, { recursive: true });
      fs.appendFileSync(path.join(web, "app.js"), "\nwindow.signInTest = { state, box, refreshSignIns, renderThread };\n");
    },
    agents: (base) => [fakeAgent("claude", path.join(base, "claude.jsonl"), { signIn: "stand-in login", signInCheck: { command: "stand-in-state.mjs", ok: "^signed in", againMs: 30 } })],
  });
});
after(async () => {
  await s?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A chat whose question the agent could not answer: it has the note about the sign-in. `times`: how often it was asked. */
async function chat(times = 1) {
  signIn(false);
  await s.post("/api/agents/claude/check", {});
  const room = (await s.post("/api/rooms", {})).body.id;
  for (let n = 1; n <= times; n++) {
    await s.post(`/api/rooms/${room}/messages`, { text: `Name a kettle for the launch (${n}).`, to: ["claude"] });
    for (let tries = 0; tries < 200; tries++) {
      if ((await s.get(`/api/rooms/${room}/messages`)).body.filter((line) => line.kind === "note").length === n) break;
      await new Promise((done) => setTimeout(done, 25));
    }
  }
  return room;
}
/** What every sign-in note you can see in the chat shows: its words, and its buttons with the yellow one marked. */
const SEEN = `[...document.querySelectorAll(".note-signin")].filter((node) => node.getClientRects().length).map((node) => ({ words: node.querySelector(".prose").innerText.trim(), buttons: [...node.querySelectorAll("button")].filter((b) => b.getClientRects().length).map((b) => (b.classList.contains("btn-you") ? "*" : "") + b.textContent.trim() + (b.disabled ? " (off)" : "")) }))`;

async function look(name, room, { flow = "", open = 1200, read = SEEN, meanwhile } = {}) {
  const had = new Set(fs.readdirSync(s.dir));
  const watching = watchPage(`${s.base}/#${room}`, { dir: s.dir, open, read, first: `void (async () => { const until = async (words) => { for (;;) { const b = [...document.querySelectorAll(".note-signin button")].find((b) => !b.disabled && b.textContent.trim() === words); if (b) return b; await new Promise((done) => setTimeout(done, 30)); } }; ${flow} })()` });
  await meanwhile?.();
  const seen = await watching;
  const shot = fs.readdirSync(s.dir).find((file) => !had.has(file) && /^page-.*\.png$/.test(file));
  if (shot && process.env.SHOTS_DIR) {
    fs.mkdirSync(process.env.SHOTS_DIR, { recursive: true });
    fs.copyFileSync(path.join(s.dir, shot), path.join(process.env.SHOTS_DIR, `${name}.png`));
  }
  return seen;
}

test("not signed in: the box shows the one step, and only the newest of several boxes does", async () => {
  const room = await chat(2);
  assert.deepEqual(await look("sign-in-before", room), [
    { words: "Claude needed a sign-in here.", buttons: [] },
    { words: "Claude needs a sign-in first. Sign in, then ask Claude again.", buttons: ["*Sign in to Claude", "Copy the command"] },
  ]);
});

test("after the sign-in the open chat says so by itself, and one click asks the same question again", async () => {
  const room = await chat();
  const seen = await look("sign-in-after", room, {
    open: 6500,
    flow: `window.steps = []; (await until("Sign in to Claude")).click(); await until("Open it again"); window.steps.push(document.querySelector(".note-signin .prose").innerText.trim()); await until("Ask Claude again"); window.steps.push("ready");`,
    read: `({ steps: window.steps, notes: ${SEEN} })`,
    meanwhile: () => new Promise((done) => setTimeout(() => done(signIn(true)), 2500)),
  });
  assert.deepEqual(seen, {
    steps: ["Waiting for your yes in the browser. This updates by itself.", "ready"],
    notes: [{ words: "Claude is signed in now.", buttons: ["*Ask Claude again"] }],
  });
  // A double click must only start one answer, even with crew changes still saving.
  const done = await look("sign-in-answered", room, {
    open: 4000,
    flow: `const retry = await until("Ask Claude again"); retry.click(); retry.click();`,
  });
  assert.deepEqual(done, []);
  const lines = (await s.get(`/api/rooms/${room}/messages`)).body;
  assert.equal(lines.filter((line) => line.kind === "msg" && line.from === "you").length, 1, "the question was not typed again");
  const answers = lines.filter((line) => line.kind === "msg" && line.from === "claude");
  assert.deepEqual(answers.map((line) => line.round), [lines.find((line) => line.from === "you").id]);
});

test("checking, working and unavailable do not confirm sign-in, and worker or draft output cannot retire a retry", async () => {
  const room = await chat();
  signIn(true);
  await s.post("/api/agents/claude/check", {});
  const states = await look("sign-in-states", room, {
    open: 2000,
    flow: `
      await until("Ask Claude again");
      const { state, refreshSignIns, renderThread } = window.signInTest;
      const agent = state.agents.get("claude");
      window.steps = [];
      for (const status of ["checking","working","off","missing","ready"]) {
        agent.status = status;
        refreshSignIns();
        window.steps.push(${SEEN});
      }
      const round = state.messages.find(m => m.kind === "note").round;
      const line = { kind:"msg", room: state.roomId, from:"claude", round, ts:new Date().toISOString(), text:"Other work" };
      for (const extras of [{id:"worker",delegation:"job"}, {id:"draft",draft:"socials"}]) {
        state.messages.push({ ...line, ...extras });
        renderThread();
        window.steps.push(${SEEN});
      }
    `,
    read: "window.steps",
  });
  const retry = [{ words: "Claude is signed in now.", buttons: ["*Ask Claude again"] }];
  const unavailable = [{ words: "Claude is unavailable. Check Agents.", buttons: [] }];
  assert.deepEqual(states, [
    [{ words: "Checking Claude’s sign-in…", buttons: [] }],
    [{ words: "Claude is busy.", buttons: [] }],
    unavailable, unavailable, retry, retry, retry,
  ]);
});

test("changing chat while the crew saves cancels the retry", async () => {
  const room = await chat();
  signIn(true);
  await s.post("/api/agents/claude/check", {});
  const result = await look("sign-in-changed-chat", room, {
    open: 1800,
    flow: `
      const retry = await until("Ask Claude again");
      const { state, box } = window.signInTest;
      window.result = { saves:0, calls:0 };
      const fetch = window.fetch.bind(window);
      window.fetch = (...args) => {
        if (String(args[0]).endsWith("/call")) window.result.calls++;
        return fetch(...args);
      };
      box.flushCrew = async id => {
        if (id === state.roomId) window.result.saves++;
        state.roomId = "elsewhere";
      };
      retry.click();
    `,
    read: "window.result",
  });
  assert.deepEqual(result, { saves: 1, calls: 0 });
});

test("you went on with another question instead: the old box is one quiet line and asks for nothing", async () => {
  const room = await chat();
  signIn(true);
  await s.post("/api/agents/claude/check", {});
  await s.post(`/api/rooms/${room}/messages`, { text: "Another one.", to: ["claude"] });
  await s.answerFrom(room, "claude");
  assert.deepEqual(await look("sign-in-went-on", room), [{ words: "Claude needed a sign-in here.", buttons: [] }]);
});

test("a box from before this change has no question with it: it says that you are signed in, and asks for nothing", async () => {
  const room = await chat();
  // The chat as an older app wrote it down, read again at a start.
  const kept = fs.readdirSync(s.home, { recursive: true }).map(String).filter((name) => name.includes(room) && name.endsWith(".jsonl")).map((name) => path.join(s.home, name));
  assert.equal(kept.length, 1, "the chat is kept in one file");
  const lines = fs.readFileSync(kept[0], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  fs.writeFileSync(kept[0], `${lines.map((line) => JSON.stringify(line.kind === "note" ? { ...line, round: undefined } : line)).join("\n")}\n`);
  signIn(true);
  await s.restart();
  assert.deepEqual(await look("sign-in-old", room), [{ words: "Claude is signed in now. Ask Claude again.", buttons: [] }]);
});
