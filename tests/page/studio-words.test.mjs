// How long the words in the Studio's box may be, in the page.
// - Each model takes words up to a length of its own. Words longer than that are never cut: the line under the
//   box says how long they may be and how long they are, and Make waits. Shorter again, Make is back.
// - Long words within the model's limit are ordered whole.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for Kie and for Higgsfield's program. Nothing is spent.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKie, fakeHiggsfield } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
let kie;
let higgs;
let s;

before(async () => {
  needsTheTool();
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } }, env: { KIE_API_KEY: KEY }, prepare: ({ bin }) => higgs.install(bin) });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

const place = async (name) => {
  const project = (await s.post("/api/projects", { name })).body;
  return { id: project.id, room: (await s.post("/api/rooms", { project: project.id })).body.id };
};
// The steps a check takes in the page. The window never shows, so after about four seconds its timers tick only
// once a second: from then on a step costs a second. The time a look is given counts that in, with room to spare.
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; try { ${lines.map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} window.__finished = true; } catch (err) { window.__stopped = String(err); } })(); "started"`;
async function look(room, read, flow, wait) {
  const got = await watchPage(`${s.base}/#${room}`, { first: flow, open: wait, read: `({ finished: window.__finished === true, stopped: window.__stopped || "", took: window.__took || [], seen: ${read} })`, dir: s.dir });
  if (process.env.LOOK_TIMES) console.log(`steps over after: ${got.took.join(", ")} ms of ${wait}`);
  assert.equal(got.stopped, "", "the steps in the page ran without an error");
  assert.equal(got.finished, true, `the page was through its steps within ${wait} ms (each step was over after: ${got.took.join(", ")} ms)`);
  return got.seen;
}
const until = (what, ms = 8000) => `for (let from = Date.now(); Date.now() - from < ${ms} && !(${what}); ) await wait(100)`;
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;
const type = (selector, text) => `{ const box = document.querySelector(${JSON.stringify(selector)}); box.focus(); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event("input", { bubbles: true })); }`;
const pressIn = (scope, words) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find((node) => node.textContent.includes(${JSON.stringify(words)}))?.click()`;
const OPEN = `document.querySelectorAll('#side-tabs [role="tab"]')[2].click(); await wait(600); ${until('document.querySelector(".make-model")')}; await wait(400)`;
const KEYS = `[...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim())`;
const openModels = 'document.querySelector(".make-model").click()';
const closeModels = 'document.querySelector("#models").hidePopover()';
const find = (text) => type("#models .picker-find", text);
const pickModel = (name) => `[...document.querySelectorAll("#models .pick-models .picker-item")].find((row) => row.querySelector("b").textContent.trim() === ${JSON.stringify(name)})?.click(); ${until(`${KEYS}.some((key) => key.startsWith(${JSON.stringify(name)})) && document.querySelector("#models .pick-settings .pick-who")?.textContent.trim() === ${JSON.stringify(name)} && !/Reading/.test(document.querySelector("#models .pick-settings").textContent)`)}`;
// What the box says about making it: the line under it, whether Make is on, and what Make says when pointed at.
const BOX = `{ note: document.querySelector("#make-note").hidden ? "" : ${tidy("#make-note")}, off: document.querySelector("#make-send").disabled, send: document.querySelector("#make-send").title, typed: document.querySelector("#make-input").value.length }`;
/** Words of exactly this many characters, with no space at either end. */
const wordsOf = (n) => "A long shot of a kite. ".repeat(Math.ceil(n / 23)).slice(0, n - 1) + ".";
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");

test("words longer than the model takes are not cut: the box says so and Make waits; long words within the limit are ordered whole", async () => {
  const at = await place("Long words");
  const from = kie.calls.length;
  const TOO_LONG = "Kling 2.6 takes words of up to 2,500 characters. Yours are 2,600: shorten them, or pick a model that takes more.";
  const seen = await look(
    at.room,
    `({ start: window.__start, long: window.__long, tried: window.__tried, edge: window.__edge, short: window.__short, flash: window.__flash })`,
    steps(
      OPEN,
      pressIn(".make-kind .seg-item", "Video"),
      until('document.querySelector(".make-seconds")'),
      openModels,
      find("kling 2.6"),
      pickModel("Kling 2.6"),
      closeModels,
      type("#make-input", wordsOf(2400)),
      `window.__start = ${BOX}`,
      type("#make-input", wordsOf(2600)),
      `window.__long = ${BOX}`,
      // Return in the box does not order it either.
      'document.querySelector("#make-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))',
      `window.__tried = { flash: document.querySelector("#make-flash").hidden ? "" : ${tidy("#make-flash")}, typed: document.querySelector("#make-input").value.length }`,
      // Spaces around the words are not sent, so they do not count: 2,500 characters and spaces are fine.
      type("#make-input", `  ${wordsOf(2500)}   `),
      `window.__edge = ${BOX}`,
      'document.querySelector("#make-send").click()',
      until('document.querySelector("#make-input").value === ""', 5000),
      `window.__short = ${BOX}`,
    ),
    22500,
  );
  assert.deepEqual([seen.start.note, seen.start.off, seen.start.send], ["", false, "Make the video (Return)"]);
  assert.deepEqual([seen.long.note, seen.long.off, seen.long.send, seen.long.typed], [TOO_LONG, true, TOO_LONG, 2600], "the words stay as they were typed");
  assert.deepEqual(seen.tried, { flash: TOO_LONG, typed: 2600 });
  assert.deepEqual([seen.edge.note, seen.edge.off], ["", false]);
  assert.equal(seen.short.typed, 0, "ordered: the box is empty again");
  const [asked] = orders(from);
  assert.equal(asked.body.input.prompt, wordsOf(2500), "all the words went to Kie, without the spaces around them");
  assert.equal(orders(from).length, 1, "the words that were too long were never ordered");
});
