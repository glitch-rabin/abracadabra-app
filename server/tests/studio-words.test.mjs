// How long the words of an order may be.
// - Each model takes words up to a length of its own, which Kie states on the model's page (Seedance 2.5:
//   20,480 characters; Kling 2.6: 2,500). The Studio goes by that: it has no limit of its own.
// - Words are never cut. Words longer than the model takes are refused before anything is sent, in plain words.
// - Words within the model's limit are sent whole, however long they are.
// Found with the first real order (23 Nov 2026): a prompt of more than 4,000 characters was cut at 4,000
// without a word, for a model that takes 20,480.
// Nothing is ordered for real and nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { menuFrom, modeOf, modesOf } from "../studio-kie-menu.mjs";
import { startServer, fakeKie, fakeHiggsfield } from "./helpers.mjs";

const f = (type, more = {}) => ({ type, about: "", ...more });
const model = (id, kind, title, fields, family = "Acme") => ({ model: id, kind, family, title, about: "", page: "", fields });
const lineOf = (...models) => menuFrom({ models }).entries[0];

test("a model says how long its words may be, where Kie states it", () => {
  const stated = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: f("string", { required: true, longest: 5000 }) }));
  assert.equal(modeOf(stated, false).wordsMost, 5000);
  const open = lineOf(model("acme/zoom", "picture", "Acme - Zoom", { prompt: f("string", { required: true }) }));
  assert.equal(modeOf(open, false).wordsMost, 0, "not stated: no limit is made up");
  // What a voice says is its words: the limit of that field.
  const voice = lineOf(model("acme/speak", "sound", "Acme - Speak", { text: f("string", { required: true, longest: 3000 }) }));
  assert.equal(modeOf(voice, false).wordsMost, 3000);
  // Each way a line is made has its own.
  const { entries } = menuFrom({ models: [model("acme/zoom-text-to-image", "picture", "Acme - Zoom Text to Image", { prompt: f("string", { required: true, longest: 800 }) }), model("acme/zoom-image-to-image", "picture", "Acme - Zoom Image to Image", { prompt: f("string", { required: true, longest: 2000 }), image_urls: f("list of string", { required: true }) })] });
  assert.deepEqual([modesOf(entries[0]).words.wordsMost, modesOf(entries[0]).picture.wordsMost], [800, 2000]);
});

const DESCRIBED = JSON.parse(fs.readFileSync(new URL("../kie-models.json", import.meta.url), "utf8"));
const MENU = menuFrom(DESCRIBED).entries;
const most = (id, withThings = false) => modeOf(MENU.find((entry) => entry.id === id) || assert.fail(`${id} is on the menu`), withThings)?.wordsMost;

test("the real menu: each model's own limit, as Kie's page states it", () => {
  assert.equal(most("bytedance/seedance-2-5"), 20480);
  assert.equal(most("bytedance/seedance-2-5-flash"), 20480);
  assert.equal(most("kling-2.6/text-to-video"), 2500);
  assert.equal(most("nano-banana-2-lite"), 20000);
  assert.equal(most("seedream/5-lite-text-to-image"), 2995, "\"4–2995 characters\": the longest, not the shortest");
  assert.equal(most("wan/2-6-text-to-video"), 5000, "\"a minimum of 2 characters and a maximum of 5,000\"");
  assert.equal(most("happyhorse-1-1/text-to-video"), 5000, "\"5,000 non-Chinese characters\"");
  // Stated far down in a long sentence: the whole sentence is read, not only its beginning.
  assert.equal(most("grok-imagine/text-to-video"), 5000);
  // Music: Kie gives one limit for each version, and the longest is taken: Kie itself refuses what is too long for the version in use.
  assert.equal(most("ai-music-api/generate"), 5000);
  // Kie states none: no limit is made up.
  assert.equal(most("gpt-image/1.5-text-to-image"), 0);
});

test("the real menu: how many lines state a limit for their words", () => {
  const lines = MENU.flatMap((entry) => [modeOf(entry, false), modeOf(entry, true)].filter((mode) => mode && mode.words));
  const stated = lines.filter((mode) => mode.wordsMost > 0);
  assert.ok(stated.every((mode) => mode.wordsMost >= 200 && mode.wordsMost <= 400_000), `every limit is a plausible length: ${[...new Set(stated.map((mode) => mode.wordsMost))].sort((a, b) => a - b).join(", ")}`);
  assert.deepEqual([lines.length, stated.length], [186, 184], "read the limits again when this changes");
});

// ---------------------------------------------------------------- the server
const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 } }, env: { KIE_API_KEY: KEY }, prepare: ({ bin }) => higgs.install(bin) });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

async function over(id) {
  for (let tries = 0; tries < 400; tries++) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(40);
  }
  throw new Error("the job did not end in time");
}
const orders = (from) => kie.calls.slice(from).filter((call) => call.path === "/api/v1/jobs/createTask");
/** Words of exactly this many characters, with no space at either end. */
const wordsOf = (n) => "A long shot of a kite. ".repeat(Math.ceil(n / 23)).slice(0, n - 1) + ".";

test("the page is told how long a model's words may be", async () => {
  const about = (await s.get(`/api/studio-sources/kie/models/${encodeURIComponent("bytedance/seedance-2-5")}`)).body;
  assert.deepEqual([about.modes.words.wordsMost, about.modes.picture.wordsMost], [20480, 20480]);
  assert.equal((await s.get(`/api/studio-sources/kie/models/${encodeURIComponent("kling-2.6/text-to-video")}`)).body.modes.words.wordsMost, 2500);
});

test("long words are sent whole: nothing is cut", async () => {
  const project = (await s.post("/api/projects", { name: "Long words" })).body;
  const from = kie.calls.length;
  // The first real order was cut at 4,000 characters. Seedance 2.5 takes 20,480.
  const said = wordsOf(6000);
  const job = (await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "video", model: "bytedance/seedance-2-5", prompt: said, shape: "9:16", seconds: 5 })).body;
  assert.equal(job.prompt.length, 6000, "the job keeps all of them");
  await over(job.id);
  assert.equal(orders(from)[0].body.input.prompt, said, "and Kie gets all of them");
  // Right at the limit is fine.
  const atLimit = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "video", model: "kling-2.6/text-to-video", prompt: wordsOf(2500), shape: "16:9" });
  assert.equal(atLimit.status, 200);
  await over(atLimit.body.id);
  assert.equal(orders(from)[1].body.input.prompt.length, 2500);
  // A model for which Kie states no limit takes them as they are.
  const open = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", model: "gpt-image/1.5-text-to-image", prompt: wordsOf(9000), shape: "1:1" });
  assert.equal(open.status, 200);
  await over(open.body.id);
  assert.equal(orders(from)[2].body.input.prompt.length, 9000);
  // Spaces around the words are not sent, and do not count.
  const padded = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "video", model: "kling-2.6/text-to-video", prompt: `   ${wordsOf(2500)}   `, shape: "16:9" });
  assert.equal(padded.status, 200);
  await over(padded.body.id);
});

test("words longer than the model takes are refused before anything is sent, in plain words", async () => {
  const project = (await s.post("/api/projects", { name: "Too long" })).body;
  const from = kie.calls.length;
  const refused = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "video", model: "kling-2.6/text-to-video", prompt: wordsOf(2501), shape: "16:9" });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, "Kling 2.6 takes words of up to 2,500 characters. Yours are 2,501: shorten them, or pick a model that takes more.");
  assert.deepEqual(orders(from), [], "nothing was ordered");
  assert.deepEqual((await s.get("/api/studio")).body.jobs.filter((job) => job.project === project.id), [], "and no job was kept");
  // No source takes a whole book: words beyond any limit are refused too, also where Kie states none.
  const book = await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", model: "gpt-image/1.5-text-to-image", prompt: wordsOf(100_001), shape: "1:1" });
  assert.equal(book.status, 400);
  assert.equal(book.body.error, "These words are 100,001 characters long. That is more than can be sent: shorten them.");
  // Higgsfield's program states no limit: long words go as they are.
  const there = await s.post("/api/studio-jobs", { project: project.id, source: "higgsfield", kind: "picture", model: "nano_banana_2", prompt: wordsOf(6000) });
  assert.equal(there.status, 200);
  assert.equal(there.body.prompt.length, 6000);
  await over(there.body.id);
});
