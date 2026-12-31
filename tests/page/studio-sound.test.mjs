// Sound in the Studio, in the page: a voice that says what you type, music, sound effects.
// - Sound is the third kind in the box, with its own models. A voice has no shape and no length to pick.
// - The voice is picked from a long list: a box to find one, and a button on each to listen first.
// - A sound on the wall says its words and its length, plays where it is, and opens big with a player.
// - A sound that was made can be added to the box: with a picture it is a talking person.
// - A sound an agent made shows under its answer in the chat: it plays there, and goes on when the chat is drawn again.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for Kie and for Higgsfield's program. Nothing is spent, and no voice is fetched from the
// internet: playing is stood in for, and says which address it would have played. Nothing is heard on the Mac:
// the window turns everything down to nothing (see window.mjs), and one check reads that it did.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeKie, fakeHiggsfield, fakeAgent } from "../../server/tests/helpers.mjs";
import { tinySound } from "../../server/tests/media.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let s;

before(async () => {
  needsTheTool();
  // Three seconds, so a tile can say "0:03". Words with "a minute" in them get a sound just under a minute.
  kie = await fakeKie({ key: KEY, sound: (task) => tinySound(/a minute/.test(task.input.text || "") ? 59.6 : 3) });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } }, env: { KIE_API_KEY: KEY }, prepare: ({ bin }) => higgs.install(bin), agents: (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl"))] });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

async function done(id) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(40);
  }
  throw new Error("the job did not end in time");
}
/** A project, with what is asked for on its wall: a voice line, a picture. The newest is first on the wall. */
async function wall(name, { voice = false, picture = false } = {}) {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  const make = async (fields) => done((await s.post("/api/studio-jobs", { project: project.id, source: "kie", ...fields })).body.id);
  if (picture) await make({ kind: "picture", model: "nano-banana-2-1", prompt: "A face, looking into the camera", shape: "1:1" });
  if (voice) await make({ kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Welcome to the show" });
  return { id: project.id, room, folder: project.folder };
}

// Each step is followed by a short rest. The window never shows, so after about four seconds its timers tick only
// once a second: from then on a step costs a second. The time a look is given counts that in, with room to spare.
// The page keeps when each step was over, so a run that is not through in time says where the time went
// (LOOK_TIMES=1 prints it for every look).
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); const began = Date.now(); window.__took = []; try { ${lines.flat().map((line) => `${line}; await wait(350); window.__took.push(Date.now() - began);`).join(" ")} window.__finished = true; } catch (err) { window.__stopped = String(err); } })(); "started"`;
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
// Playing is stood in for: nothing is fetched or heard. A press on play says so with the address, and the
// player hears "play" and "pause" as it would.
const QUIET = `window.__played = []; HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); this.dispatchEvent(new Event("play")); return Promise.resolve(); }; HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event("pause")); }`;
const OPEN = `${QUIET}; document.querySelectorAll('#side-tabs [role="tab"]')[2].click(); await wait(600); ${until('document.querySelector(".make-model")')}; await wait(500)`;
const SOUND = `[...document.querySelectorAll(".make-kind .seg-item")].find((node) => node.textContent.trim() === "Sound").click(); ${until(`${"[...document.querySelectorAll('#make-keys .make-pill')].some((node) => node.textContent.includes('ElevenLabs'))"}`)}`;
const KEYS = `[...document.querySelectorAll("#make-keys .seg-item, #make-keys .make-pill")].map((node) => node.textContent.trim())`;
const BOX = `{ keys: ${KEYS}, hint: document.querySelector("#make-input").placeholder, off: document.querySelector("#make-send").disabled, send: document.querySelector("#make-send").title, note: document.querySelector("#make-note").hidden ? "" : ${tidy("#make-note")} }`;
const TILES = `[...document.querySelectorAll("#wall .tile")].map((tile) => (tile.className.match(/is-(picture|video|sound|page|making|failed)/) || [])[1])`;
const openModels = 'document.querySelector(".make-model").click()';
const closeModels = 'document.querySelector("#models").hidePopover()';
const pickModel = (name) => `[...document.querySelectorAll("#models .pick-models .picker-item")].find((row) => row.querySelector("b").textContent.trim() === ${JSON.stringify(name)})?.click(); ${until(`${KEYS}.some((key) => key.startsWith(${JSON.stringify(name)})) && !/Reading/.test(document.querySelector("#models .pick-settings").textContent)`)}`;
// A long setting in the picker: its name, its box to find a choice, its rows (name, what it is like, ticked or not).
const LONG = `[...document.querySelectorAll("#models .models-setting.is-long")].map((group) => ({ name: group.querySelector(".menu-title").textContent.trim(), find: group.querySelector(".setting-find").placeholder, count: group.querySelectorAll(".setting-row").length, rows: [...group.querySelectorAll(".setting-row")].slice(0, 3).map((row) => [row.querySelector("b").textContent.trim(), row.querySelector("small")?.textContent.trim() || "", row.querySelector(".picker-item").getAttribute("aria-selected") === "true"]), listen: [...group.querySelectorAll(".setting-listen")].slice(0, 2).map((button) => button.dataset.listen), picked: group.querySelector('.picker-item[aria-selected="true"] b')?.textContent.trim() || "" }))`;
const CHIPS = `[...document.querySelectorAll("#models .models-setting:not(.is-long)")].map((group) => [group.querySelector(".menu-title").textContent.trim(), [...group.querySelectorAll(".picker-item")].map((row) => row.querySelector("b").textContent.trim() + (row.getAttribute("aria-selected") === "true" ? " *" : ""))])`;
const send = 'document.querySelector("#make-send").click()';
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");

test("Sound is the third kind in the box: a voice says what you type, and the sound lands on the wall", async () => {
  const at = await wall("Voiceover");
  const from = kie.calls.length;
  kie.control.steps = 12; // slow enough to see it being made
  const seen = await look(
    at.room,
    `({ box: window.__box, kinds: window.__kinds, start: window.__start, making: window.__making, wall: ${TILES}, tile: (() => { const tile = document.querySelector("#wall .tile.is-sound"); return tile ? { words: ${tidy("#wall .tile.is-sound .tile-sound-words")}, length: ${tidy("#wall .tile.is-sound .tile-kind")}, play: tile.querySelector(".tile-play").title } : null; })() })`,
    steps(
      OPEN,
      `window.__kinds = [...document.querySelectorAll(".make-kind .seg-item")].map((node) => node.textContent.trim())`,
      // An empty wall offers a way in: "A voiceover" takes the box to Sound and waits for the words.
      pressIn(".wall-starts .btn", "A voiceover"),
      `window.__start = { kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), box: document.querySelector("#make-input").value, focus: document.activeElement.id }`,
      SOUND,
      `window.__box = ${BOX}`,
      type("#make-input", "Good morning, Seoul."),
      send,
      `window.__making = { tiles: ${TILES}, title: ${tidy("#wall .tile.is-making b")}.replace(/\\d+:\\d+$/, "").trim(), words: ${tidy("#wall .tile.is-making .tile-words")} }`,
      until('document.querySelector("#wall .tile.is-sound .tile-kind")?.textContent.includes(":")'),
    ),
    11000,
  ).finally(() => (kie.control.steps = 1));
  assert.deepEqual(seen.kinds, ["Picture", "Video", "Sound"]);
  assert.deepEqual(seen.start, { kind: "Sound", box: "", focus: "make-input" }, "a voice says exactly what you type, so the starter writes nothing for you");
  assert.deepEqual(seen.box, { keys: ["Picture", "Video", "Sound", "Kie", "ElevenLabs Multilingual v2"], hint: "Type what it should say", off: false, send: "Make the sound (Return)", note: "" }, "a voice has no shape and no length to pick");
  assert.deepEqual(seen.making, { tiles: ["making"], title: "Making the sound", words: "Good morning, Seoul." }, "while it is made, the wall says so");
  assert.deepEqual(seen.wall, ["sound"]);
  assert.deepEqual(seen.tile, { words: "Good morning, Seoul.", length: "0:03", play: "Play" }, "the tile says the words and how long the sound is");
  assert.deepEqual(orders(from)[0].body, { model: "elevenlabs/text-to-speech-multilingual-v2", input: { text: "Good morning, Seoul.", voice: "EkK5I93UQWFDigLMpZcX" } });
});

test("the voice is picked from a long list: a box to find one, and a button on each to listen first", async () => {
  const at = await wall("Voices");
  const from = kie.calls.length;
  const seen = await look(
    at.room,
    `({ first: window.__first, found: window.__found, kept: window.__kept, picked: window.__picked, heard: window.__heard, stopped: window.__quiet })`,
    steps(
      OPEN,
      SOUND,
      openModels,
      `{ const group = document.querySelector("#models .models-setting.is-long"); const row = group.querySelector('.picker-item[aria-selected="true"]').getBoundingClientRect(); const list = group.querySelector(".setting-list").getBoundingClientRect(); window.__first = { long: ${LONG}[0], chips: ${CHIPS}, inView: row.top >= list.top - 1 && row.bottom <= list.bottom + 1, middle: Math.abs((row.top + row.bottom) / 2 - (list.top + list.bottom) / 2) < row.height, wide: document.querySelector("#models").classList.contains("has-long") }; }`,
      type("#models .setting-find", "story"),
      `window.__found = { long: ${LONG}[0], typing: document.activeElement === document.querySelector("#models .setting-find") }`,
      // Listening does not pick: the press plays the voice's own sample, a second press stops it.
      'document.querySelector("#models .setting-listen").click()',
      `window.__heard = { played: window.__played.slice(), lit: document.querySelector("#models .setting-listen").classList.contains("is-playing"), says: document.querySelector("#models .setting-listen").title, pill: ${KEYS}.at(-1) }`,
      'document.querySelector("#models .setting-listen").click()',
      `window.__quiet = { lit: document.querySelector("#models .setting-listen").classList.contains("is-playing"), says: document.querySelector("#models .setting-listen").title }`,
      'document.querySelector("#models .setting-row .picker-item").click()',
      `window.__picked = { pill: ${KEYS}.at(-1), open: document.querySelector("#models").matches(":popover-open"), found: document.querySelector("#models .setting-find").value }`,
      type("#models .setting-find", ""),
      `window.__kept = ${LONG}[0].picked`,
      closeModels,
      type("#make-input", "Once upon a time"),
      send,
      "await wait(1500)",
    ),
    19500,
  );
  // The whole list: 83 voices under Kie's own names, the one in use ticked and in sight, in the middle of the
  // list. (It is scrolled there once the picker has its final width: scrolled before, it only stayed in sight by
  // luck, and a line more above the list put it out of sight.)
  assert.deepEqual([seen.first.long.name, seen.first.long.find, seen.first.long.count, seen.first.long.picked, seen.first.inView, seen.first.middle, seen.first.wide], ["Voice", "Find a voice", 83, "James", true, true, true]);
  assert.deepEqual(seen.first.long.rows[0], ["Adam", "Dominant, Firm", false], "a voice's name, and under it what it is like");
  assert.deepEqual(seen.first.long.listen, ["https://static.aiquickdraw.com/elevenlabs/voice/pNInz6obpgDQGcFmaJgB.mp3", "https://static.aiquickdraw.com/elevenlabs/voice/Xb7hH8MSUJpSbSDYk0k2.mp3"], "each one's own sample, at the address Kie gives for it");
  assert.deepEqual(seen.first.chips, [], "a long list is not a row of chips");
  // Typing narrows it, and the keyboard stays in the box.
  assert.deepEqual([seen.found.long.count, seen.found.long.rows, seen.found.typing], [1, [["George", "Warm, Captivating Storyteller", false]], true]);
  assert.deepEqual(seen.heard, { played: ["https://static.aiquickdraw.com/elevenlabs/voice/JBFqnCBsd6RMkjVDRZzb.mp3"], lit: true, says: "Stop", pill: "ElevenLabs Multilingual v2" }, "listening plays that voice and picks nothing");
  assert.deepEqual(seen.stopped, { lit: false, says: "Listen" });
  assert.deepEqual(seen.picked, { pill: "ElevenLabs Multilingual v2, George", open: true, found: "story" }, "picked: the pill says the voice by its name, and the picker stays as it is");
  assert.equal(seen.kept, "George");
  assert.deepEqual(orders(from)[0].body.input, { text: "Once upon a time", voice: "JBFqnCBsd6RMkjVDRZzb" });
});

test("a sound on the wall plays where it is, one at a time, and opens big with a player", async () => {
  const at = await wall("Player", { voice: true });
  await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "sound", model: "elevenlabs/text-to-speech-multilingual-v2", prompt: "Just under a minute" })).body.id);
  await done((await s.post("/api/studio-jobs", { project: at.id, source: "kie", kind: "sound", model: "ai-music-api/generate", prompt: "A slow morning beat" })).body.id);
  const seen = await look(
    at.room,
    `({ wall: window.__wall, one: window.__one, two: window.__two, big: window.__big, filter: window.__filter })`,
    steps(
      OPEN,
      until('document.querySelectorAll("#wall .tile.is-sound .tile-kind").length === 4 && [...document.querySelectorAll("#wall .tile.is-sound .tile-kind")].every((node) => node.textContent.includes(":"))'),
      `window.__wall = [...document.querySelectorAll("#wall .tile.is-sound")].map((tile) => [${"tile.querySelector('.tile-sound-words').textContent.trim()"}, tile.querySelector(".tile-kind").textContent.trim()])`,
      'document.querySelectorAll("#wall .tile-play")[0].click()',
      `window.__one = { playing: [...document.querySelectorAll("#wall .tile.is-sound")].map((tile) => tile.classList.contains("is-playing")), says: document.querySelectorAll("#wall .tile-play")[0].title, open: document.querySelector("#viewer").open, played: window.__played.map((address) => new URL(address).pathname.split("/").at(-1)) }`,
      // Another one: the first stops.
      'document.querySelectorAll("#wall .tile-play")[3].click()',
      `window.__two = [...document.querySelectorAll("#wall .tile.is-sound")].map((tile) => tile.classList.contains("is-playing"))`,
      'document.querySelectorAll("#wall .tile.is-sound .tile-open")[3].click()',
      `window.__big = (() => { const box = document.querySelector("#viewer"); const audio = box.querySelector(".viewer-sound audio"); return { open: box.open, player: Boolean(audio) && audio.controls, heard: audio ? audio.volume : -1, from: audio ? new URL(audio.src).pathname.replace(/^.*\\/projects\\/[^/]+\\//, "") : "", buttons: [...box.querySelectorAll(".viewer-bar .btn")].map((node) => node.textContent.trim()), words: ${tidy("#viewer .viewer-words span")}, model: ${tidy("#viewer .viewer-words small")}, tiles: [...document.querySelectorAll("#wall .tile.is-sound")].map((tile) => tile.classList.contains("is-playing")) }; })()`,
      'document.querySelector("#viewer .icon-btn").click()',
      pressIn("#studio-filter .seg-item", "Sounds"),
      `window.__filter = { labels: [...document.querySelectorAll("#studio-filter .seg-item")].map((node) => node.textContent.trim()), tiles: ${TILES} }`,
    ),
    12500,
  );
  // Suno makes two songs for one order: both are on the wall, with the voice lines under them. A sound of 59.6
  // seconds is a minute long, not "0:60".
  assert.deepEqual(seen.wall, [["A slow morning beat", "0:03"], ["A slow morning beat", "0:03"], ["Just under a minute", "1:00"], ["Welcome to the show", "0:03"]]);
  assert.deepEqual([seen.one.playing, seen.one.says, seen.one.open], [[true, false, false, false], "Pause", false], "a press on its button plays it there: the big view stays shut");
  assert.equal(seen.one.played.length, 1);
  assert.deepEqual(seen.two, [false, false, false, true], "one sound at a time");
  assert.deepEqual(seen.big, { open: true, player: true, heard: 0, from: "artifact", buttons: ["Add to the box", "Hand to an agent", "Open", "Show in folder"], words: "Welcome to the show", model: "ElevenLabs Multilingual v2", tiles: [false, false, false, false] }, "opened big it has its own player: the tile stops");
  assert.deepEqual(seen.filter, { labels: ["All", "Pictures", "Videos", "Sounds", "Pages"], tiles: ["sound", "sound", "sound", "sound"] });
});

test("a sound that was made is the voice of a talking person: added to the box, it goes with a picture", async () => {
  const at = await wall("Talking", { voice: true, picture: true });
  const [from, uploads] = [kie.calls.length, kie.uploads.length];
  const seen = await look(
    at.room,
    `({ added: window.__added, ready: window.__ready })`,
    steps(
      OPEN,
      'document.querySelector("#wall .tile.is-sound .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Add to the box"),
      `window.__added = { kind: document.querySelector('.make-kind [aria-selected="true"]').textContent.trim(), open: document.querySelector("#viewer").open, things: [...document.querySelectorAll("#make-from .thing")].map((thing) => thing.className.replace("thing is-", "")), name: ${tidy("#make-from .thing-name")} }`,
      'document.querySelector("#wall .tile.is-picture .tile-open").click()',
      pressIn("#viewer .viewer-bar .btn", "Add to the box"),
      openModels,
      type("#models .picker-find", "avatar standard"),
      pickModel("Kling AI Avatar Standard"),
      closeModels,
      `window.__ready = { trays: [...document.querySelectorAll("#make-from .tray")].map((tray) => [tray.querySelector(".tray-name").textContent.trim(), [...tray.querySelectorAll(".thing")].map((thing) => thing.className.replace("thing is-", ""))]), off: document.querySelector("#make-send").disabled }`,
      type("#make-input", "She looks into the camera and speaks"),
      send,
      "await wait(1600)",
    ),
    16500,
  );
  assert.deepEqual([seen.added.kind, seen.added.open, seen.added.things], ["Video", false, ["sound"]], "a voice is for a video: the box goes there");
  assert.match(seen.added.name, /^welcome-to-the-show-[a-z0-9]{6}\.wav$/);
  assert.deepEqual(seen.ready, { trays: [["Picture", ["picture"]], ["Sound", ["sound"]]], off: false });
  assert.deepEqual(kie.uploads.slice(uploads).map((one) => one.name).sort(), ["picture.png", "sound.wav"]);
  assert.deepEqual([orders(from)[0].body.model, Object.keys(orders(from)[0].body.input).sort()], ["kling/ai-avatar-standard", ["audio_url", "image_url", "prompt"]]);
});

test("music has its own switches, and a source without sound models says so", async () => {
  const at = await wall("Music");
  const from = kie.calls.length;
  const seen = await look(
    at.room,
    `({ music: window.__music, other: window.__other })`,
    steps(
      OPEN,
      SOUND,
      openModels,
      `window.__rows = [...document.querySelectorAll("#models .pick-models .picker-item")].map((row) => [row.querySelector("b").textContent.trim(), row.querySelector("small")?.textContent.trim() || ""])`,
      pickModel("Suno Music"),
      `[...[...document.querySelectorAll("#models .models-setting")].find((group) => group.querySelector(".menu-title").textContent.trim() === "Instrumental").querySelectorAll(".picker-item")].find((row) => row.textContent.trim() === "On").click()`,
      `window.__music = { rows: window.__rows, chips: ${CHIPS}, takes: [...document.querySelectorAll("#models .models-takes li")].map((node) => node.textContent.trim()), box: null }`,
      closeModels,
      `window.__music.box = ${BOX}`,
      type("#make-input", "A slow morning beat"),
      send,
      "await wait(1500)",
      // Higgsfield's program here has pictures and videos only.
      'document.querySelector(".make-source").click()',
      pressIn("#menu .menu-item", "Higgsfield"),
      "await wait(900)",
      `window.__other = ${BOX}`,
    ),
    19500,
  );
  assert.deepEqual(seen.music.rows, [
    ["ElevenLabs Multilingual v2", ""],
    ["ElevenLabs Voice Isolation", "Needs a sound file"],
    ["ElevenLabs Turbo 2.5", ""],
    ["Suno Music", ""],
    ["Suno Cover", "Needs a sound file"],
    ["Suno Extend a Sound File", "Needs a sound file"],
    ["Suno Sound Effects", ""],
    ["Suno Speech", ""],
  ]);
  assert.deepEqual(seen.music.chips, [["Instrumental", ["On *", "Off"]], ["Version", ["V6 *", "V6 Mini", "V6 Wild"]]]);
  assert.deepEqual(seen.music.takes, ["Pictures, up to 5", "Video", "Sound"], "a song can go by pictures, a video or a sound");
  assert.deepEqual(seen.music.box, { keys: ["Picture", "Video", "Sound", "Kie", "Suno Music, Instrumental on"], hint: "Describe the sound: a song, a mood, an effect", off: false, send: "Make the sound (Return)", note: "" });
  assert.deepEqual(orders(from)[0].body, { model: "ai-music-api/generate", input: { prompt: "A slow morning beat", custom_mode: false, instrumental: true, model: "V6" } });
  assert.deepEqual(seen.other, { keys: ["Picture", "Video", "Sound", "Higgsfield"], hint: "Describe the sound: a song, a mood, an effect", off: true, send: "Make the sound (Return)", note: "Higgsfield has no sound models here. Pick another place to make it with." });
});

test("in a chat, a sound an agent made shows under its answer: it plays there, goes on when the chat is drawn again, and opens big", async () => {
  const project = (await s.post("/api/projects", { name: "Jingles" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "make sound: Jingle", to: ["maker"] });
  const answer = await s.answerFrom(room, "maker");
  const CARD = 'document.querySelector(".take .made-card")';
  const seen = await look(
    room,
    `({ card: window.__card, playing: window.__playing, again: window.__again, big: window.__big, wall: window.__wall, link: window.__link })`,
    steps(
      QUIET,
      until('document.querySelector(".take .made-card.is-sound .made-length")?.textContent.trim()'),
      `window.__card = (() => { const card = ${CARD}; card.__first = true; return { kind: [...card.classList].find((name) => name.startsWith("is-")), name: ${tidy(".take .made-card .made-name")}, length: ${tidy(".take .made-card .made-length")}, play: card.querySelector(".made-play").title, from: new URL(card.querySelector("audio").src).pathname.replace(/^.*\\/rooms\\/[^/]+\\//, "") }; })()`,
      'document.querySelector(".take .made-play").click()',
      `window.__playing = { lit: ${CARD}.classList.contains("is-playing"), says: ${CARD}.querySelector(".made-play").title, open: document.querySelector("#viewer").open, played: window.__played.length }`,
      // The chat is drawn again (here: the answer is pinned). The sound is not cut off: it is the very same card.
      pressIn(".take .acts .act", "Pin"),
      until('document.querySelector(".take .pinned")'),
      `window.__again = { pinned: Boolean(document.querySelector(".take .pinned")), same: ${CARD}.__first === true, lit: ${CARD}.classList.contains("is-playing") }`,
      // Opened big it has its own player: the one under the answer stops.
      'document.querySelector(".take .made-open").click()',
      `window.__big = { open: document.querySelector("#viewer").open, player: Boolean(document.querySelector("#viewer .viewer-sound audio[controls]")), buttons: [...document.querySelectorAll("#viewer .viewer-bar .btn")].map((node) => node.textContent.trim()), lit: ${CARD}.classList.contains("is-playing") }`,
      'document.querySelector("#viewer .icon-btn").click()',
      // A link to a sound file in an answer opens it the same way.
      `{ const link = document.createElement("a"); link.className = "text-file"; link.dataset.file = ${JSON.stringify(answer.files[0])}; link.textContent = "the jingle"; document.querySelector(".take .body").append(link); link.click(); }`,
      until('document.querySelector("#viewer").open'),
      `window.__link = { open: document.querySelector("#viewer").open, player: Boolean(document.querySelector("#viewer .viewer-sound audio[controls]")), name: ${tidy("#viewer .viewer-name")} }`,
      'document.querySelector("#viewer .icon-btn").click()',
      // And it is on the Studio's wall, as a sound by that agent.
      'document.querySelectorAll(\'#side-tabs [role="tab"]\')[2].click()',
      until('document.querySelector("#wall .tile.is-sound .tile-kind")?.textContent.trim()'),
      `window.__wall = { tiles: ${TILES}, words: ${tidy("#wall .tile.is-sound .tile-sound-words")}, length: ${tidy("#wall .tile.is-sound .tile-kind")} }`,
    ),
    15500,
  );
  assert.deepEqual(seen.card, { kind: "is-sound", name: "Jingle.wav", length: "0.4 s", play: "Play", from: "artifact" }, "a sound under a second says so, not 0:00");
  assert.deepEqual(seen.playing, { lit: true, says: "Pause", open: false, played: 1 }, "a press on its button plays it under the answer");
  assert.deepEqual(seen.again, { pinned: true, same: true, lit: true }, "drawn again, it is the same card and still playing");
  assert.deepEqual(seen.big, { open: true, player: true, buttons: ["Open", "Show in folder"], lit: false });
  assert.deepEqual(seen.link, { open: true, player: true, name: "Jingle.wav" });
  assert.deepEqual(seen.wall, { tiles: ["sound"], words: "Jingle.wav", length: "0.4 s" });
});
