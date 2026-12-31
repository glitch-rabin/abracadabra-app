// A picture with layers in the Studio, on the server's side (the page's part is web/studio-picture.js):
// - a model that is asked for "svg" hands back an SVG: the Studio keeps it under that ending (under ".png" it
//   showed as a broken picture), and serves it locked, with the fonts and pictures inside it let through
// - what an order would cost is asked without ordering anything (Higgsfield's program estimates it)
// - a picture made in the page is kept on the project's wall: a real picture only, never over another file, and
//   only from the app's own page
// The service is a stand-in for Higgsfield's program (server/tests/fake-higgsfield.mjs): nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeHiggsfield, png, HIGGSFIELD_NANO_BANANA_3, HIGGSFIELD_GPT_IMAGE_2_6 } from "./helpers.mjs";
import { endingOf } from "../studio.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const LAYERED = `<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350" width="1080" height="1350"><ns0:g id="layer-headline"><ns0:text x="540" y="130" font-family="'Archivo Black', sans-serif" font-size="84" fill="#FFFFFF">USE AI</ns0:text></ns0:g></ns0:svg>`;
let higgs;
let s;

before(async () => {
  higgs = await fakeHiggsfield({ signedIn: true, layered: LAYERED });
  higgs.set({ models: [...higgs.state().models, HIGGSFIELD_NANO_BANANA_3, HIGGSFIELD_GPT_IMAGE_2_6] });
  s = await startServer({ config: { studio: { pollMs: 15, signInPollMs: 60 } }, prepare: ({ bin }) => higgs.install(bin) });
  await s.post("/api/studio-sources/higgsfield/check", {});
});

after(async () => {
  await s?.stop();
  higgs?.stop();
});

async function over(id) {
  for (const from = Date.now(); Date.now() - from < 8000; ) {
    const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(20);
  }
  throw new Error("the job was not over in time");
}
const creates = () => higgs.asked().filter((words) => words[1] === "create");
const design = (project) => ({ project, source: "higgsfield", kind: "picture", model: "nano_banana_3", prompt: "An ad with live text", shape: "4:5", settings: { output_format: "svg", thinking_level: "high" } });

test("a finished file's ending: an SVG by its address or by what its host says it is, and everything else as before", () => {
  assert.equal(endingOf("https://files.example/hf/job_1.svg", "application/octet-stream", "picture"), "svg");
  assert.equal(endingOf("https://files.example/hf/job_1", "image/svg+xml; charset=utf-8", "picture"), "svg");
  assert.equal(endingOf("https://files.example/hf/job_1.png", "image/png", "picture"), "png");
  assert.equal(endingOf("https://files.example/hf/job_1", "image/jpeg", "picture"), "jpg");
  assert.equal(endingOf("https://files.example/hf/job_1", "application/octet-stream", "picture"), "png");
  assert.equal(endingOf("https://files.example/hf/job_1", "application/octet-stream", "video"), "mp4");
});

test("a model asked for an SVG: the picture with layers is kept as an SVG, stands on the wall, and is served locked with its own fonts let through", async () => {
  const project = (await s.post("/api/projects", { name: "Layers" })).body;
  const started = await s.post("/api/studio-jobs", design(project.id));
  assert.equal(started.status, 200, started.body?.error);
  const job = await over(started.body.id);

  assert.deepEqual([job.state, job.error, job.modelName, job.settings], ["done", "", "Nano Banana 3", { output_format: "svg", thinking_level: "high" }]);
  assert.deepEqual(creates().at(-1).slice(2), ["nano_banana_3", "--prompt", "An ad with live text", "--aspect_ratio", "4:5", "--output_format", "svg", "--thinking_level", "high", "--json"]);
  assert.match(job.files[0], /\/studio\/an-ad-with-live-text-[a-z0-9]+\.svg$/);
  assert.equal(fs.readFileSync(job.files[0], "utf8"), LAYERED, "the file is kept as it came");

  const [made] = (await s.get(`/api/projects/${project.id}/made`)).body.items;
  assert.deepEqual([made.kind, made.model, path.extname(made.name)], ["picture", "Nano Banana 3", ".svg"]);

  const served = await fetch(`${s.base}/api/projects/${project.id}/artifact?path=${encodeURIComponent(made.file)}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "image/svg+xml");
  const rules = served.headers.get("content-security-policy");
  for (const rule of ["sandbox", "default-src 'none'", "script-src 'none'", "img-src data:", "font-src data:"]) assert.ok(rules.split("; ").includes(rule), `it is served with "${rule}"`);
  assert.equal(await served.text(), LAYERED);
});

test("what an order would cost is asked without ordering: Higgsfield's program estimates it, and no job is made", async () => {
  const project = (await s.post("/api/projects", { name: "Prices" })).body;
  const before = creates().length;
  const jobs = (await s.get("/api/studio")).body.jobs.length;

  const quoted = await s.post("/api/studio-price", design(project.id));
  assert.equal(quoted.status, 200, quoted.body?.error);
  assert.deepEqual(quoted.body, { price: { per: "", low: 2, high: 2 }, usd: 0, sourceName: "Higgsfield" });
  // The program was asked for its estimate with what the order says, and for nothing else.
  assert.deepEqual(higgs.asked().at(-1).slice(0, 3), ["generate", "cost", "nano_banana_3"]);
  assert.equal(creates().length, before, "nothing was ordered");
  assert.equal((await s.get("/api/studio")).body.jobs.length, jobs, "no job stands in the Studio");

  // An order that could not be made is said so here too, before a key is pressed.
  const wrong = await s.post("/api/studio-price", { ...design(project.id), settings: { output_format: "tiff" } });
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'Nano Banana 3 has no "tiff" for File type. Pick it again.']);
  assert.equal((await s.post("/api/studio-price", { ...design("no-such-project") })).status, 404);

  // The program names no price: the answer says that no price is known.
  higgs.set({ costSays: "no" });
  assert.equal((await s.post("/api/studio-price", design(project.id))).body.price, null);
  higgs.set({ costSays: "" });
});

test("a picture made in the page is kept on the wall: a real picture only, never over another file, and only from the app's own page", async () => {
  const project = (await s.post("/api/projects", { name: "Kept" })).body;
  const picture = png(40, 50, [255, 212, 0]);
  const keep = (name, bytes, headers = {}) =>
    fetch(`${s.base}/api/projects/${project.id}/made`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), "X-Words": encodeURIComponent("Use AI to find customers"), Cookie: s.pass, ...headers }, body: bytes }).then(async (res) => ({ status: res.status, body: await res.json() }));

  const first = await keep("use-ai-to-find-customers.png", picture);
  assert.equal(first.status, 200, first.body?.error);
  assert.deepEqual([first.body.name, first.body.kind], ["use-ai-to-find-customers.png", "picture"]);
  const file = path.join(project.folder, "studio", "use-ai-to-find-customers.png");
  assert.ok(fs.readFileSync(file).equals(picture), "the picture is in the project's studio folder, as it was sent");

  // The same name again: a file of its own, the first one stays.
  const second = await keep("use-ai-to-find-customers.png", png(40, 50, [12, 12, 12]));
  assert.equal(second.body.name, "use-ai-to-find-customers-2.png");
  assert.ok(fs.readFileSync(file).equals(picture));

  // Both stand on the wall as something you made: no model to make them again with, and no price.
  const made = (await s.get(`/api/projects/${project.id}/made`)).body.items;
  assert.deepEqual(made.map((one) => one.name).sort(), ["use-ai-to-find-customers-2.png", "use-ai-to-find-customers.png"]);
  assert.deepEqual([made[0].kind, made[0].by, made[0].model, made[0].prompt, made[0].credits, made[0].estimate], ["picture", "you", "Picture editor", "Use AI to find customers", null, null]);
  const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === first.body.job.id);
  assert.deepEqual([job.state, job.source, job.model, job.kind], ["done", "here", "", "picture"]);

  // Not a picture, whatever its name says: it is not kept.
  const text = await keep("notes.png", Buffer.from("<svg onload=alert(1)>"));
  assert.deepEqual([text.status, text.body.error], [415, "A picture is kept as a PNG, a JPEG or a WebP."]);
  assert.equal((await keep("drawing.svg", Buffer.from(LAYERED))).status, 415);
  assert.equal((await keep("empty.png", Buffer.alloc(0))).status, 400);
  // A name that reaches out of the folder is only a name here.
  const out = await keep("../../outside.png", picture);
  assert.equal(out.body.name, "outside.png");
  assert.ok(fs.existsSync(path.join(project.folder, "studio", "outside.png")));
  assert.equal(fs.readdirSync(path.join(project.folder, "studio")).length, 3, "three pictures, and nothing else");

  // Without the page's pass nothing is kept.
  const stranger = await keep("stranger.png", picture, { Cookie: "" });
  assert.equal(stranger.status, 403);
  assert.equal(fs.existsSync(path.join(project.folder, "studio", "stranger.png")), false);
});
