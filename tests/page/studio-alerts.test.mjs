// The Studio says when a job is over, wherever you are. A video can take ten minutes: nobody waits on its tile.
// - In a chat, with the window in sight: a note in the corner ("Your picture is ready", or that it could not be
//   made, with the reason). A click on it opens the Studio.
// - The Studio's tab counts what ended since you last looked there, until you look. The count is kept when the
//   page is loaded again.
// - The window out of sight: the number on the Dock icon goes up (the app reads it from the page's title), and
//   with Alerts on the Mac shows an alert.
// - In the Studio itself, in sight: none of this. The wall shows it.
// - A job you stopped yourself is no news.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with a stand-in for the generation service. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKie } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let kie;
let s;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  kie = await fakeKie();
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } }, env: { KIE_API_KEY: "stand-in-key" } });
});

after(async () => {
  await s?.stop();
  kie?.stop();
});

const place = async (name) => {
  const project = (await s.post("/api/projects", { name })).body;
  return { id: project.id, room: (await s.post("/api/rooms", { project: project.id })).body.id };
};
// The window never shows, so after about four seconds its timers tick only once a second: a step then costs a second.
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(350);`).join(" ")} })(); "started"`;
const look = (room, read, flow, wait = 5200) => watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read, dir: s.dir });
// The window of a check tells every page that it is out of sight, whatever else is on the screen
// (tests/page/check-window.test.mjs). This tells the page that it is in front.
const IN_FRONT = `Object.defineProperty(document, "hidden", { configurable: true, get: () => false })`;
const order = (project, prompt, more = { kind: "picture", model: "nano-banana" }) => `window.__job = (await (await fetch("/api/studio-jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(${JSON.stringify({ project, prompt, ...more })}) })).json()).id`;
const VIDEO = { kind: "video", model: "seedance-2-5-flash", shape: "9:16", seconds: 5 };
const until = (what, ms = 6000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const tab = (name) => `[...document.querySelectorAll("#side-tabs [role=tab]")].find((node) => node.textContent.trim().startsWith(${JSON.stringify(name)})).click()`;
const TABS = `[...document.querySelectorAll("#side-tabs [role=tab]")].map((node) => [...node.querySelectorAll(".nav-label, .inbox-count")].map(part => part.textContent.trim()).join(" ") + (node.getAttribute("aria-selected") === "true" ? " (open)" : ""))`;
const NOTES = `[...document.querySelectorAll("#toasts .toast")].map((node) => [node.querySelector(":scope > b").textContent.trim(), node.querySelector(":scope > b + span").textContent.trim()])`; // the face in front of them is a span too
const STUDIO_TAB = `[...document.querySelectorAll("#side-tabs [role=tab]")].find((node) => node.textContent.trim().startsWith("Studio"))`;
const ALERT_SWITCH = `document.querySelector('#settings-content [role=switch][aria-label="Alerts"]')`;
const ended = `${NOTES}.length > 0`;

test("a job that ends while you are in a chat says so in a note, and the Studio's tab counts it until you look", async () => {
  const at = await place("Kites");
  const seen = await look(
    at.room,
    `({ note: window.__note, tabs: window.__tabs, says: window.__says, then: { tabs: ${TABS}, studio: document.querySelector("#app").classList.contains("is-studio"), project: document.querySelector("#studio-project")?.textContent.trim() || "", notes: ${NOTES}.length, title: document.title } })`,
    steps(IN_FRONT, order(at.id, "A red kite over a harbour"), until(ended), `window.__note = ${NOTES}; window.__tabs = ${TABS}; window.__says = ${STUDIO_TAB}.title`, `document.querySelector("#toasts .toast").click()`, "await wait(700)"),
  );
  assert.deepEqual(seen.note, [["Your picture is ready", "A red kite over a harbour"]]);
  assert.deepEqual(seen.tabs, ["Inbox", "Chats (open)", "Studio 1", "Socials", "Growth"]);
  assert.equal(seen.says, "1 thing finished since you looked here");
  // The note took you to the Studio, on the project it was made in: looked at, so the count is gone.
  assert.deepEqual({ tabs: seen.then.tabs, studio: seen.then.studio, notes: seen.then.notes }, { tabs: ["Inbox", "Chats", "Studio (open)", "Socials", "Growth"], studio: true, notes: 0 });
  assert.equal(seen.then.project, "Kites");
  assert.ok(!/^\(\d+\)/.test(seen.then.title), "in sight nothing was missed: no number for the Dock icon");
});

test("a job that could not be made says so too, with the reason", async () => {
  const at = await place("Fails");
  const seen = await look(at.room, `({ note: ${NOTES}, tabs: ${TABS} })`, steps(IN_FRONT, order(at.id, "fail: The words were refused"), until(ended)), 4400);
  assert.deepEqual(seen.note, [["Your picture could not be made", "Kie could not make it: The words were refused"]]);
  assert.deepEqual(seen.tabs, ["Inbox", "Chats (open)", "Studio 1", "Socials", "Growth"]);
});

test("the count on the Studio's tab is kept when the page is loaded again, and looking at the Studio clears it", async () => {
  const at = await place("Kept");
  // (Before the page is loaded again it is no longer told that it is in front: a page that takes itself to be
  // in front saves what it has when it goes away, and that would hide a count that was never saved.)
  const again = await look(at.room, TABS, steps(IN_FRONT, order(at.id, "A paper boat"), until(ended), "delete document.hidden", "location.reload()"), 6000);
  assert.deepEqual(again, ["Inbox", "Chats (open)", "Studio 1", "Socials", "Growth"]);
  const looked = await look(at.room, `({ tabs: ${TABS}, back: window.__back })`, steps(IN_FRONT, order(at.id, "A paper plane"), until(ended), tab("Studio"), "await wait(500)", tab("Chats"), `window.__back = ${TABS}`), 6400);
  assert.deepEqual(looked.back, ["Inbox", "Chats (open)", "Studio", "Socials", "Growth"], "looked at: it does not count again");
});

test("with the window out of sight the number on the Dock icon goes up, and with Alerts on the Mac shows an alert", async () => {
  const at = await place("Away");
  // The Mac's alerts, as the page sees them: here they are only written down.
  const ALERTS = `window.Notification = class { static permission = "granted"; static requestPermission = async () => "granted"; constructor(title, more) { (window.__alerts ||= []).push([title, more.body, String(more.tag).startsWith("studio:")]); } }`;
  const seen = await look(
    at.room,
    `({ alerts: window.__alerts || [], title: document.title, tabs: ${TABS}, switch: ${ALERT_SWITCH}.getAttribute("aria-checked") })`,
    steps(ALERTS, `document.querySelector("#settings-open").click(); document.querySelector("#settings-general").click(); ${ALERT_SWITCH}.click()`, order(at.id, "A lighthouse at dusk", VIDEO), until(`/^\\(1\\)/.test(document.title)`), order(at.id, "fail: The service is busy"), until(`/^\\(2\\)/.test(document.title)`)),
    7400,
  );
  assert.equal(seen.switch, "true", "Alerts are on");
  assert.deepEqual(seen.alerts, [
    ["Your video is ready", "A lighthouse at dusk", true],
    ["Your picture could not be made", "Kie could not make it: The service is busy", true],
  ]);
  assert.match(seen.title, /^\(2\) /, "two things were missed: the Dock icon says 2");
  assert.deepEqual(seen.tabs, ["Inbox", "Chats (open)", "Studio 2", "Socials", "Growth"]);
});

test("in the Studio itself, in sight, a job that ends is no news: the wall shows it", async () => {
  const at = await place("Here");
  const seen = await look(
    at.room,
    `({ notes: ${NOTES}, tabs: ${TABS}, title: document.title, tiles: [...document.querySelectorAll("#wall .tile")].map((tile) => (tile.classList.contains("is-picture") ? "picture" : tile.classList.contains("is-failed") ? "failed" : "other")) })`,
    steps(IN_FRONT, tab("Studio"), "await wait(600)", order(at.id, "A green door"), until(`document.querySelector("#wall .tile.is-picture")`), order(at.id, "fail: No"), until(`document.querySelector("#wall .tile.is-failed")`)),
    7400,
  );
  assert.deepEqual({ notes: seen.notes, tabs: seen.tabs }, { notes: [], tabs: ["Inbox", "Chats", "Studio (open)", "Socials", "Growth"] });
  assert.ok(!/^\(\d+\)/.test(seen.title));
  assert.deepEqual(seen.tiles.slice().sort(), ["failed", "picture"]);
});

test("a job you stopped yourself is no news", async () => {
  const at = await place("Stopped");
  kie.control.hold = true;
  try {
    const seen = await look(
      at.room,
      `({ notes: ${NOTES}, tabs: ${TABS}, state: window.__state })`,
      steps(IN_FRONT, order(at.id, "A long road"), "await wait(500)", `await fetch("/api/studio-jobs/" + window.__job + "/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })`, "await wait(700)", `window.__state = (await (await fetch("/api/studio")).json()).jobs.find((job) => job.id === window.__job)?.state`),
      5200,
    );
    assert.deepEqual(seen, { notes: [], tabs: ["Inbox", "Chats (open)", "Studio", "Socials", "Growth"], state: "stopped" });
  } finally {
    kie.control.hold = false;
  }
  await sleep(50);
});
