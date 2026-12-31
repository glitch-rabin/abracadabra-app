// An agent asks for something to be made in the Studio: the card in the chat.
// - The card says who asks, with which model, at what price, and the words. It has two answers, "Make it" and
//   "Not now". There is no "Always allow" and no "Don't ask in this project" on it: spending asks every time.
// - It stays when the agent's answer is over, and the chat counts as one that needs you.
// - "Make it" orders: the card goes, the chat says what you allowed, and once it is made the chat says so, with
//   one click to see it on the Studio's wall. "Not now" orders nothing.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with a free stand-in agent and a stand-in for Kie. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeKie } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let s;

before(async () => {
  needsTheTool();
  kie = await fakeKie({ key: KEY });
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40, doorWaitMs: 300 } },
    env: { KIE_API_KEY: KEY },
  });
});

after(async () => {
  await s?.stop();
  kie?.stop();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); try { ${lines.map((line) => `${line}; await wait(400);`).join(" ")} window.__finished = true; } catch (err) { window.__stopped = String(err && err.stack || err); } })(); "started"`;
async function look(room, read, flow = steps(), wait = 4000) {
  const got = await watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read: `({ finished: window.__finished === true, stopped: window.__stopped || "", seen: ${read} })`, dir: s.dir });
  assert.equal(got.stopped, "", "the steps in the page ran without an error");
  assert.equal(got.finished, true, "the page was through its steps in time");
  return got.seen;
}
const orders = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length;
const TABS = `[...document.querySelectorAll("#side-tabs [role=tab]")].map(node=>[...node.querySelectorAll(".nav-label,.inbox-count")].map(n=>n.textContent.trim()).join(" "))`;
const text = (scope, selector) => `(${scope}.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() ?? null)`;
const CARDS = `[...document.querySelectorAll(".ask-studio")].map((card) => ({ who: ${text("card", ".ask-studio-who")}, model: ${text("card", ".ask-studio-model")}, source: ${text("card", ".ask-studio-source")}, price: ${text("card", ".ask-studio-price b")}, money: ${text("card", ".ask-studio-price span")}, words: ${text("card", ".ask-studio-words")}, about: ${text("card", ".ask-studio-about")}, buttons: [...card.querySelectorAll("button")].map((node) => node.textContent.trim()), promise: ${text("card", ".ask-studio-promise")} }))`;
const NOTES = `[...document.querySelectorAll("#blocks .note")].map((node) => (node.querySelector(".prose") || node).textContent.replace(/\\s+/g, " ").trim())`;
const press = (words) => `[...document.querySelectorAll(".ask-studio button")].find((node) => node.textContent.trim() === ${JSON.stringify(words)}).click()`;

/** A chat in which the stand-in agent asked for a picture, and has finished its answer. Gives the chat, its project and the request. */
async function asked(name, words, more = "") {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: `studio make: picture | ${words}${more}`, to: ["codex"] });
  await s.answerFrom(room, "codex");
  const request = (await s.get("/api/state")).body.asks.find((ask) => ask.room === room && ask.studio);
  assert.ok(request, "the agent's request waits for an answer");
  return { project, room, request: request.id };
}

test("an agent's request is a card of its own in the chat: who asks, the model, the price, the words, and two answers", async () => {
  const at = await asked("The card", "A red kite over a harbour");
  const seen = await look(at.room, `({ cards: ${CARDS}, plain: document.querySelectorAll(".ask:not(.ask-studio)").length, live: document.querySelectorAll(".take.is-live").length, tabs: ${TABS}, last: document.querySelector("#blocks").lastElementChild?.className || "" })`);
  assert.deepEqual(seen.cards, [
    {
      who: "Codex wants to make a picture",
      model: "Nano Banana 2.1",
      source: "Kie",
      price: "About 4 credits",
      money: "$0.02",
      words: "A red kite over a harbour",
      about: "1:1",
      buttons: ["Make it", "Not now"], // no "Always allow", no "Don't ask in this project": spending asks every time
      promise: "Nothing is ordered until you say so.",
    },
  ]);
  assert.equal(seen.plain, 0, "it is not the card agents get for using a tool");
  assert.equal(seen.live, 0, "the agent's answer is over, and the card is still there");
  assert.match(seen.last, /\bask-studio\b/, "it stands at the end of the chat");
  assert.deepEqual(seen.tabs, ["Inbox 1", "Chats", "Studio", "Socials", "Growth"], "the chat counts as one that needs you");
  await s.post(`/api/asks/${at.request}`, { optionId: "no" });
});

test('"Make it" orders: the card goes, the chat says what you allowed, and once it is made one click shows it on the wall', async () => {
  const at = await asked("Make it", "A paper boat on a pond");
  const sent = orders();
  const seen = await look(
    at.room,
    `({ cards: document.querySelectorAll(".ask-studio").length, notes: ${NOTES}.slice(-2), show: document.querySelector("#blocks .note .note-studio")?.textContent.trim() || "", wall: window.__wall, studioOpen: document.querySelector("#app").classList.contains("is-studio") })`,
    steps(press("Make it"), "await wait(1800)", 'document.querySelector("#blocks .note .note-studio").click(); await wait(1500)', 'window.__wall = document.querySelectorAll("#wall .tile").length'),
    9000,
  );
  assert.equal(seen.cards, 0);
  assert.deepEqual(seen.notes, ["You said yes: Codex makes a picture with Nano Banana 2.1. About 4 credits ($0.02)", "The picture Codex asked for is ready. It is on the Studio's wall of this project."]);
  assert.equal(seen.show, "Show it in the Studio");
  assert.deepEqual([seen.studioOpen, seen.wall, orders() - sent], [true, 1, 1], "the Studio opens at this project's wall, where the picture is");
});

test('"Not now" orders nothing: the card goes, and the chat says that you said no', async () => {
  const at = await asked("Not now", "A kite nobody wants");
  const sent = orders();
  const seen = await look(at.room, `({ cards: document.querySelectorAll(".ask-studio").length, notes: ${NOTES}.slice(-1), tabs: ${TABS} })`, steps(press("Not now"), "await wait(900)"), 5000);
  assert.deepEqual([seen.cards, seen.notes, orders() - sent], [0, ["You said no to Codex's picture with Nano Banana 2.1."], 0]);
  assert.deepEqual(seen.tabs, ["Inbox", "Chats", "Studio", "Socials", "Growth"], "nothing needs you any more");
});

test("a request that arrives while you are in another chat says so in a note: who, what, the model and the price", async () => {
  const elsewhere = await s.newRoom();
  const project = (await s.post("/api/projects", { name: "Arrives" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  // The note goes away by itself after a few seconds: the page keeps what it said as soon as it is there.
  const page = look(
    elsewhere,
    `({ notes: window.__notes || [], tabs: ${TABS} })`,
    steps('for (let from = Date.now(); Date.now() - from < 7000 && !document.querySelector("#toasts .toast"); ) await wait(100)', 'window.__notes = [...document.querySelectorAll("#toasts .toast")].map((node) => [node.querySelector("b").textContent.trim(), node.querySelector("b + span")?.textContent.trim() || ""])'),
    11000,
  );
  await sleep(2500); // the page is open on the other chat and listens
  await s.post(`/api/rooms/${room}/messages`, { text: "studio make: picture | A lighthouse at dusk", to: ["codex"] });
  const seen = await page;
  assert.deepEqual(seen.notes[0], ["Codex wants to make a picture", "Nano Banana 2.1, about 4 credits. A lighthouse at dusk"], "the request is said first; the agent's answer gets its own note after it");
  assert.equal(seen.tabs[0], "Inbox", "the toast is global but the count belongs to the visible project");
  const open = (await s.get("/api/state")).body.asks.find((ask) => ask.room === room);
  await s.post(`/api/asks/${open.id}`, { optionId: "no" });
});
