// What a newcomer sees of an agent whose program is on this Mac and was never set up:
// - No agent program is started while the welcome is open, nor by itself after it when nobody can tell whether it is
//   set up: that waits until you ask it something, or open the list of its models.
// - When it then cannot start a chat, the note says the next step, and the agent is not shown as ready any more.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with free stand-in agents.
// It needs the Mac test tool: `npm run test:mac` builds it (build/shell-tests).
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, root } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-not-set-up-"));
const agent = (folder, id, more = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), kind: "acp", command: process.execPath, args: [path.join(root, "server/tests/not-set-up-agent.mjs"), id], env: { STARTS: path.join(folder, "starts.txt"), SET_UP: path.join(folder, `${id}.set-up`) }, ...more });
const startsIn = (folder) => (fs.existsSync(path.join(folder, "starts.txt")) ? fs.readFileSync(path.join(folder, "starts.txt"), "utf8").trim().split("\n") : []);
const newFolder = () => fs.mkdtempSync(path.join(dir, "one-"));
const signedIn = { signInCheck: { command: "echo signed-in", ok: "signed-in" } };

before(() => needsTheTool());
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const press = (query) => document.querySelector(query).click(); await wait(1500); ${lines.join(" ")} })(); "started"`;
const THROUGH = `press("#welcome .welcome-go"); await wait(200); press("#welcome .welcome-go"); await wait(200); document.querySelectorAll("#welcome .welcome-choice")[1].click(); await wait(200); press("#welcome .welcome-go"); await wait(900);`;
const ASK = `const input = document.querySelector("#input"); input.focus(); input.value = "Hello"; input.dispatchEvent(new Event("input", { bubbles: true })); await wait(100); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await wait(1800);`;

test("while the welcome is open no agent is started, not even one that is signed in", async () => {
  const folder = newFolder();
  const s = await startServer({ agents: () => [agent(folder, "fresh"), agent(folder, "known", signedIn)], env: { ABRACADABRA_PARTS: "" } });
  try {
    const seen = await watchPage(s.base, { open: 2500, read: `document.querySelector("#welcome h1")?.textContent || ""`, dir });
    assert.equal(seen, "Connect one agent");
    assert.deepEqual(startsIn(folder), []);
  } finally {
    await s.stop();
  }
});

test("after the welcome, one that nobody can tell about waits for your first question, and then says what is wrong", async () => {
  const folder = newFolder();
  const s = await startServer({ agents: () => [agent(folder, "fresh", { setUp: "fresh setup" })], env: { ABRACADABRA_PARTS: "" } });
  try {
    const read = `({
      welcome: Boolean(document.querySelector("#welcome")),
      flash: window.flashed || "",
      holder: document.querySelector("#input").placeholder,
      count: document.querySelector(".buddies-head small").textContent,
      note: document.querySelector("#blocks .note")?.textContent || "",
      line: document.querySelector("#blocks .note code")?.textContent || "",
      buttons: [...document.querySelectorAll("#blocks .note button")].map((one) => one.textContent.trim()),
      chip: document.querySelector("#crew-chip").textContent.trim(),
    })`;
    const HEAR = `new MutationObserver(() => { const said = document.querySelector("#flash")?.textContent; if (said) window.flashed = said; }).observe(document.body, { subtree: true, childList: true, characterData: true });`;
    const first = await watchPage(s.base, { first: steps(HEAR, THROUGH), open: 4200, read, dir });
    assert.equal(first.welcome, false);
    assert.equal(first.holder, "Ask Fresh");
    assert.equal(first.flash, "Ask Fresh something to find out whether it is set up.", "it is not said that all is set when nobody knows");
    assert.equal(first.count, "1 installed", "not counted as ready");
    assert.deepEqual(startsIn(folder), [], "not started by itself");
    // The page is opened again: it still waits.
    const then = await watchPage(s.base, { first: steps(ASK), open: 4800, read, dir });
    assert.equal(startsIn(folder).length, 1, "one start, for your question");
    assert.equal(then.count, "0 of 1 ready");
    assert.match(then.note, /It may not be set up yet\. Set it up, then ask it again\. What it said: Internal error/);
    assert.equal(then.line, "fresh setup");
    assert.deepEqual(then.buttons, ["Copy", "Ask Fresh again"]);
    assert.equal(then.chip, "Fresh · Not ready");
    // Set up in the meantime: one press on the note brings the answer.
    fs.writeFileSync(path.join(folder, "fresh.set-up"), "");
    const well = await watchPage(s.base, {
      first: steps(`[...document.querySelectorAll("#blocks .note button")].find((one) => one.textContent.trim() === "Ask Fresh again").click(); await wait(1500);`),
      open: 4000,
      read: `({ said: document.querySelector("#blocks").textContent.includes("Here I am."), left: [...document.querySelectorAll("#blocks .note button")].map((one) => one.textContent.trim()) })`,
      dir,
    });
    assert.deepEqual(well, { said: true, left: [] }, "it answered, and the old note asks for nothing any more");
  } finally {
    await s.stop();
  }
});

test("an agent you worked with before is looked at by itself, as ever: its model stands in the box", async () => {
  const folder = newFolder();
  fs.writeFileSync(path.join(folder, "fresh.set-up"), "");
  const s = await startServer({ agents: () => [agent(folder, "fresh")] });
  try {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["fresh"] });
    for (let tries = 0; tries < 200 && !(await s.get(`/api/rooms/${room}/messages`)).body.some((m) => m.from === "fresh"); tries++) await new Promise((done) => setTimeout(done, 25));
    await s.restart();
    const before = startsIn(folder).length;
    const count = await watchPage(s.base, { open: 2500, read: `document.querySelector(".buddies-head small").textContent`, dir });
    assert.equal(count, "1 of 1 ready");
    assert.equal(startsIn(folder).length, before + 1, "its list of models is read, as before");
  } finally {
    await s.stop();
  }
});
