import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool } from "./window.mjs";
import { look as calmLook, steps, CLICK, FOCUS, TYPE, ENTER, KEY, ATTACH } from "./calm.mjs";

let s;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  needsTheTool();
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { models: "option" }),
      fakeAgent("slow", path.join(dir, "slow.jsonl"), { waitMs: 900_000 }),
    ],
  });
});

after(async () => {
  await s?.stop();
});

const look = (room, read, flow = "", opts = {}) => calmLook(s, room, read, { flow, ...opts });
const chatWith = async (fields) => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, fields);
  return room;
};
const messages = async (room) => (await s.get(`/api/rooms/${room}/messages`)).body;
const turnsIn = async (room) => (await s.get("/api/state")).body.turns.filter((t) => t.room === room).length;
const working = async () => {
  const room = await chatWith({ one: true, to: ["slow"] });
  await s.post(`/api/rooms/${room}/messages`, { text: "Take your time", to: ["slow"] });
  for (let i = 0; i < 60 && !(await turnsIn(room)); i++) await sleep(50);
  return room;
};
const answered = async () => {
  const room = await chatWith({ one: true, to: ["codex"] });
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["codex"] });
  await s.answerFrom(room, "codex");
  return room;
};

const SEND = 'document.querySelector("#send").textContent.trim()';
const HOLDER = 'document.querySelector("#input").placeholder';
const INK = 'document.querySelector("#send").classList.contains("is-ink")';
const BOX = `({ send: ${SEND}, lit: document.querySelector("#send").classList.contains("is-lit"), ink: ${INK}, tip: document.querySelector("#send").title, holder: ${HOLDER} })`;
const HERO = `(() => {
  const h2 = document.querySelector("#desk .hero h2");
  const st = h2 ? getComputedStyle(h2) : null;
  const box = document.querySelector("#desk .surface").getBoundingClientRect();
  const stageEl = document.querySelector("#stage");
  const stage = stageEl.getBoundingClientRect();
  const h2r = h2 ? h2.getBoundingClientRect() : { bottom: 0 };
  return {
    text: h2?.textContent.trim() || "",
    size: st?.fontSize || "",
    weight: st?.fontWeight || "",
    paint: st?.backgroundImage || "",
    inkFill: Boolean(st && st.webkitTextFillColor === st.color),
    lede: Boolean(document.querySelector(".hero .lede")),
    starters: document.querySelectorAll(".starter").length,
    middle: Math.round(box.top + box.height / 2 - (stage.top + stage.height / 2)),
    gap: Math.round(box.top - h2r.bottom),
    scrolls: stageEl.scrollHeight > stageEl.clientHeight + 1,
  };
})()`;

test("Send is quiet on an empty box, yellow with words, and the placeholder names who reads", async () => {
  const room = await chatWith({ one: true, to: ["codex"] });
  assert.deepEqual(await look(room, BOX), { send: "Ask", lit: false, ink: false, tip: "↵ Ask · ⌥↵ Write it down", holder: "Ask Codex" });
  assert.equal((await look(room, BOX, steps(TYPE("Hello")))).lit, true);
  assert.equal((await look(room, BOX, steps(ATTACH, "await wait(900)"))).lit, true, "a file alone lights Send");
  assert.deepEqual(await look(await chatWith({ one: false, to: ["codex", "slow"] }), `[${SEND}, ${HOLDER}]`), ["Ask 2", "Ask Codex and Slow"]);
  assert.deepEqual(await look(await chatWith({ one: true, lead: "codex", to: ["codex"] }), `[${SEND}, ${HOLDER}]`), ["Run", "Give Codex the goal"]);
});

test("while an agent works here Send reads Stop, in ink; a click stops it, and so does ⌘.", async () => {
  const room = await working();
  assert.deepEqual(await look(room, BOX), { send: "Stop", lit: false, ink: true, tip: "Stop  ⌘.", holder: "Ask Slow" });
  await look(room, "1", steps(CLICK("#send"), "await wait(800)"));
  assert.equal(await turnsIn(room), 0);
  const again = await working();
  await look(again, "1", steps(KEY({ key: ".", code: "Period", metaKey: true }), "await wait(800)"));
  assert.equal(await turnsIn(again), 0);
});

test("Return while an agent works sends the words as a follow-up: the run keeps going, the box empties, the new message is in the chat; Return in an empty box does nothing", async () => {
  const room = await working();
  await look(room, "1", steps(ENTER(), "await wait(800)"));
  assert.deepEqual([await turnsIn(room), (await messages(room)).length], [1, 1], "an empty box: nothing is sent and nothing stops");
  const seen = await look(room, `({ words: document.querySelector("#input").value, send: ${SEND} })`, steps(TYPE("One more thing"), ENTER(), "await wait(800)"));
  assert.deepEqual(seen, { words: "", send: "Stop" });
  assert.equal(await turnsIn(room), 1, "Return never stops a run");
  const said = await messages(room);
  assert.deepEqual([said.length, said.at(-1).text, said.at(-1).to], [2, "One more thing", ["slow"]]);
});

test("Return while an input method is still composing a word sends nothing", async () => {
  const room = await chatWith({ one: true, to: ["codex"] });
  const words = await look(room, "document.querySelector('#input').value", steps(TYPE("にほん"), ENTER({ isComposing: true })));
  assert.equal(words, "にほん");
  assert.equal((await messages(room)).length, 0);
});

test("holding ⌥: Send reads Add to-do in an empty chat and Add note in a chat with messages, in ink", async () => {
  const hold = KEY({ key: "Alt", altKey: true });
  assert.deepEqual(await look(await chatWith({ one: true, to: ["codex"] }), `[${SEND}, ${INK}]`, steps(hold)), ["Add to-do", true]);
  assert.deepEqual(await look(await answered(), `[${SEND}, ${INK}]`, steps(hold)), ["Add note", true]);
});

test("⌥↵ in a chat with messages adds a note that nobody is asked about", async () => {
  const room = await answered();
  const flash = await look(room, `document.querySelector("#flash").textContent`, steps(TYPE("For later"), ENTER({ altKey: true }), "await wait(600)"));
  const last = (await messages(room)).at(-1);
  assert.deepEqual([last.text, last.to, flash], ["For later", [], "Note added to this chat"]);
  assert.equal(await turnsIn(room), 0);
});

test("⊕ opens one menu, Add a file or picture, 8 px over the box's glass, with no frame; it opens the file picker", async () => {
  const placed = `(() => { const m = document.querySelector("#plus-menu").getBoundingClientRect(), g = document.querySelector("#desk .surface").getBoundingClientRect(), p = document.querySelector("#box-plus").getBoundingClientRect(), s = getComputedStyle(document.querySelector("#plus-menu")); window.__placed = { gap8: Math.abs(g.top - m.bottom - 8) <= 1, atPlus: Math.abs(m.left - p.left) <= 1, frame: s.borderTopWidth, width: Math.round(m.width) }; })()`;
  const seen = await look(
    await chatWith({ one: true, to: ["codex"] }),
    `({ items: window.__items, placed: window.__placed, picked: window.__picked === true, closed: !document.querySelector("#plus-menu").matches(":popover-open") })`,
    steps(
      'document.querySelector("#file-pick").click = () => (window.__picked = true)',
      CLICK("#box-plus"),
      'window.__items = [...document.querySelectorAll("#plus-menu .plus-item")].map((i) => i.textContent.trim())',
      placed,
      CLICK("#plus-menu .plus-item"),
    ),
  );
  assert.deepEqual(seen, { items: ["Add a file or picture"], placed: { gap8: true, atPlus: true, frame: "0px", width: 288 }, picked: true, closed: true });
});

test("over a photo the small print in the box and the ⊕ menu takes the second ink", async () => {
  const inks = `["#desk", "#plus-menu"].map((q) => { const s = getComputedStyle(document.querySelector(q)); return s.getPropertyValue("--ink-3").trim() === s.getPropertyValue("--ink-2").trim(); })`;
  assert.deepEqual(await look(await chatWith({ one: true, to: ["codex"] }), inks, steps(CLICK("#box-plus")), { sky: "dawn" }), [true, true]);
});

test("the mic shows only where the window can listen, and Return stops it", async () => {
  const [a, b] = [await chatWith({ one: true, to: ["codex"] }), await chatWith({ one: true, to: ["codex"] })];
  const fake = `delete document.documentElement.dataset.shell; window.webkitSpeechRecognition = class { start() { window.__on = true; } stop() { window.__on = false; this.onend?.(); } }`;
  const seen = await look(
    a,
    `({ shown: !document.querySelector("#voice-btn").hidden, on: window.__on })`,
    steps(fake, `location.hash = "#${b}"`, "await wait(500)", `location.hash = "#${a}"`, "await wait(500)", CLICK("#voice-btn"), TYPE("Hi"), ENTER()),
  );
  assert.deepEqual(seen, { shown: true, on: false });
});

test("Return stops dictation for good: a late result from the stopped recognizer never puts the sent words back", async () => {
  const room = await chatWith({ one: true, to: ["codex"] });
  // Like a real one, this recognizer still delivers a final result and its end a moment after it is stopped or aborted.
  const fake = `delete document.documentElement.dataset.shell; window.webkitSpeechRecognition = class {
    start() { window.__rec = this; }
    later() { const r = [{ transcript: "Hello there" }]; r.isFinal = true; setTimeout(() => { this.onresult?.({ results: [r] }); this.onend?.(); }, 60); }
    stop() { this.later(); }
    abort() { this.later(); }
  }`;
  const say = `(() => { const r = [{ transcript: "Hello there" }]; r.isFinal = true; window.__rec.onresult({ results: [r] }); })()`;
  const seen = await look(room, `({ box: document.querySelector("#input").value, lit: document.querySelector("#send").classList.contains("is-lit") })`, steps(fake, CLICK("#voice-btn"), say, ENTER(), "await wait(600)"));
  assert.deepEqual(seen, { box: "", lit: false }, "the box stays empty after Return");
  assert.equal((await messages(room)).filter((m) => m.text === "Hello there").length, 1, "the words went out once");
});

test("an empty chat shows one line over the box, in the middle of the stage: no lede, no starters, no gradient", async () => {
  for (const size of ["1440x900", "1180x800"]) {
    const seen = await look(await s.newRoom(), HERO, "", { size });
    assert.deepEqual(
      { ...seen, middle: Math.abs(seen.middle) <= 8, gap: Math.abs(seen.gap - 20) <= 2 },
      { text: "What's the ask?", size: "38px", weight: "400", paint: "none", inkFill: true, lede: false, starters: 0, middle: true, gap: true, scrolls: false },
    );
  }
});

test("no ring around the box: the halo rests at 26% when the box is focused and turns at 55% while an agent works", async () => {
  const halo = `(() => { const s = getComputedStyle(document.querySelector("#radiance"), "::before"); const r = getComputedStyle(document.querySelector("#radiance"), "::after"); return { at: s.opacity, turns: s.animationName, ring: r.display }; })()`;
  assert.deepEqual(await look(await chatWith({ one: true, to: ["codex"] }), halo, steps(FOCUS("#input"), "await wait(400)"), { still: "transitions" }), { at: "0.26", turns: "none", ring: "none" });
  assert.deepEqual(await look(await working(), halo, "", { still: "transitions" }), { at: "0.55", turns: "ring-turn", ring: "none" });
});

test("files on the message sit as filled chips with no line around them; the old doors are gone", async () => {
  const seen = await look(
    await chatWith({ one: true, to: ["codex"] }),
    `({ lines: [...document.querySelectorAll("#attached .chip-file, #attached .chip-pic")].map((c) => getComputedStyle(c).borderTopWidth), gone: ["#todo-add", "#attach", "#stop-all", "#below", ".starter"].filter((q) => document.querySelector(q)) })`,
    steps(ATTACH, "await wait(900)"),
  );
  assert.deepEqual(seen, { lines: ["0px", "0px"], gone: [] });
});

test("legacy Mac shells focus the draft and explain keyboard dictation without starting WebKit audio", async () => {
  const room = await chatWith({one:true,to:["codex"]});
  const fake = `document.documentElement.dataset.shell="mac"; window.__opened=false;
    window.webkitSpeechRecognition=window.SpeechRecognition=class {start(){window.__opened=true}}`;
  const result = await look(room,
    `({ opened:window.__opened, focused:document.activeElement.id, note:document.querySelector("#voice-status").textContent })`,
    steps(fake,CLICK("#voice-btn")));
  assert.equal(result.opened,false);
  assert.equal(result.focused,"input");
  assert.match(result.note,/Dictation key/);
});
