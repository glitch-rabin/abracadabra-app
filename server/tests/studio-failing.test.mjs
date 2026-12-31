// When a model keeps failing on its service's side.
// Kie's Topaz Image Upscale failed every time (6 of 6, "ConnectException: Operation timed out (Connection timed out)"
// after about three minutes), on Kie's side; Kie's other models worked, and Higgsfield has Topaz too.
// - The Studio remembers, per model, how its tries went on its service. Two failures there in a row, the last one
//   within a day, mark the model as failing lately; one success clears it. It is kept across a restart.
// - The card of a job that failed on its service's side offers the same model on another service (Topaz on Kie ->
//   Topaz on Higgsfield), or else a model of another family for the same job. One click orders it there, with the
//   same picture and words, and the failed card makes way.
// - Agents see the mark in the list. An order of theirs for a failing model is turned away, with what to use instead.
// These checks use stand-ins for Kie and Higgsfield, and a stand-in agent. Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, fakeHiggsfield, png } from "./helpers.mjs";

const KEY = "stand-in-key-0006";
const WHY = "ConnectException: Operation timed out (Connection timed out)";
// Higgsfield has Topaz too, as the real one does ("topaz_image", called "Topaz"): a tool that needs one picture.
const TOPAZ = { job_type: "topaz_image", display_name: "Topaz", type: "image", params: [{ name: "image_references", type: "array", default: null, required: false }], rules: [{ cel: "size(params.image_references) == 1", message: "exactly one image_references entry is required" }] };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  higgs.set({ models: [...higgs.state().models, TOPAZ] });
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, doorWaitMs: 300 } },
    env: { KIE_API_KEY: KEY },
    prepare: ({ bin }) => higgs.install(bin),
  });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

const bring = (project, name, data) => fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: data }).then((res) => res.json());
const studio = async () => (await s.get("/api/studio")).body;
const modelOf = async (source, id) => (await studio()).sources.find((one) => one.id === source).models.find((one) => one.id === id);
async function over(id) {
  for (let tries = 0; tries < 600; tries++) {
    const job = (await studio()).jobs.find((one) => one.id === id);
    if (job && ["done", "failed", "stopped"].includes(job.state)) return job;
    await sleep(15);
  }
  throw new Error("the job did not end in time");
}
/** A project with a picture in it, and a way to order Topaz on Kie for that picture. */
async function upscaling(name) {
  const project = (await s.post("/api/projects", { name })).body;
  const { file } = await bring(project, "bottle.png", png(64, 96, [200, 120, 40]));
  const upscale = async () => over((await s.post("/api/studio-jobs", { project: project.id, source: "kie", kind: "picture", model: "topaz/image-upscale", given: [{ file }], settings: { upscale_factor: "2" } })).body.id);
  return { project, file, upscale };
}

test("a model that failed twice on its service's side is marked, and its card offers the same model on the other service", async () => {
  kie.control.failing["topaz/image-upscale"] = WHY;
  const { file, upscale } = await upscaling("Upscales");
  const first = await upscale();
  assert.deepEqual([first.state, first.error], ["failed", `Kie could not make it: ${WHY}`]);
  assert.equal((await modelOf("kie", "topaz/image-upscale")).failing, undefined, "one failure is not a pattern yet");
  const second = await upscale();
  assert.match((await modelOf("kie", "topaz/image-upscale")).failing || "", /^Its last 2 tries failed on Kie's side/);
  // The card: the same model, on Higgsfield.
  assert.deepEqual(second.instead, { source: "higgsfield", sourceName: "Higgsfield", model: "topaz_image", modelName: "Topaz" });
  // One click: ordered there, from the same picture. The failed card makes way.
  const made = await s.post(`/api/studio-jobs/${second.id}/instead`, {});
  assert.equal(made.status, 200);
  assert.deepEqual([made.body.source, made.body.model, made.body.given.map((one) => path.basename(one.file))], ["higgsfield", "topaz_image", [path.basename(file)]]);
  assert.equal((await over(made.body.id)).state, "done");
  assert.ok(!(await studio()).jobs.some((job) => job.id === second.id), "the failed card is gone");
  // Kept across a restart.
  await s.restart();
  assert.match((await modelOf("kie", "topaz/image-upscale")).failing || "", /^Its last 2 tries failed on Kie's side/);
});

test("one success clears the mark", async () => {
  delete kie.control.failing["topaz/image-upscale"];
  const { upscale } = await upscaling("Better now");
  assert.equal((await upscale()).state, "done");
  assert.equal((await modelOf("kie", "topaz/image-upscale")).failing, undefined);
});

test("cards that failed on the service's side before this was there get the offer too, and count for the mark from the first start", async () => {
  // As a real wall was on 5 Dec at 12:24: two Topaz jobs that failed on Kie's side, saved by the app before it kept a record.
  const at = new Date(Date.now() - 60_000).toISOString();
  const old = (id) => ({ id, project: "gone", source: "kie", kind: "picture", model: "topaz/image-upscale", modelName: "Topaz Image Upscale", prompt: "", shape: "", seconds: 0, settings: {}, given: [], from: "", by: "you", state: "failed", error: `Kie could not make it: ${WHY}`, task: `task-${id}`, files: [], estimate: null, credits: null, at, doneAt: at });
  const fresh = await startServer({
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15 } },
    env: { KIE_API_KEY: KEY },
    prepare: ({ dir, bin }) => {
      higgs.install(bin);
      fs.mkdirSync(path.join(dir, "home"), { recursive: true });
      fs.writeFileSync(path.join(dir, "home", "studio.json"), JSON.stringify({ jobs: [old("oldone"), old("oldtwo")], sources: [] }));
    },
  });
  try {
    const about = (await fresh.get("/api/studio")).body;
    assert.match(about.sources.find((one) => one.id === "kie").models.find((one) => one.id === "topaz/image-upscale").failing || "", /^Its last 2 tries failed on Kie's side/);
    assert.deepEqual(about.jobs.find((job) => job.id === "oldtwo").instead, { source: "higgsfield", sourceName: "Higgsfield", model: "topaz_image", modelName: "Topaz" });
  } finally {
    await fresh.stop();
  }
});

test("agents see the mark, and an order of theirs for a failing model is turned away, with what to use instead", async () => {
  kie.control.failing["topaz/image-upscale"] = WHY;
  const { project, file, upscale } = await upscaling("Agents");
  await upscale();
  await upscale();
  // A chat in that project, and the door codex was handed for it.
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const door = s.lines(path.join(s.dir, "codex.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "codex", "X-Abracadabra-Room": room, "Content-Type": "application/json" };
  const ask = (method, address, body) => fetch(`${s.base}/api/door/studio/${address}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  const listed = (await ask("GET", "models?kind=picture&find=topaz")).body.models;
  assert.match(listed.find((one) => one.id === "topaz/image-upscale")?.failing || "", /^Its last 2 tries failed on Kie's side/);
  assert.equal(listed.find((one) => one.id === "topaz_image")?.failing, undefined);
  const refused = await ask("POST", "make", { kind: "picture", model: "topaz/image-upscale", source: "kie", files: [file] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /^Topaz Image Upscale is failing on Kie's side lately: its last 2 tries failed there\./);
  assert.match(refused.body.error, /Make it with Topaz on Higgsfield instead: source higgsfield, model topaz_image\.$/);
  // Through the tool, the list says it in words.
  await s.post(`/api/rooms/${room}/messages`, { text: "Look.\nstudio models: picture | topaz", to: ["codex"] });
  const said = await s.answerFrom(room, "codex", 1);
  assert.match(said.text, /- Topaz Image Upscale \(Kie\)[^\n]*failing on Kie's side lately[^\n]*source: kie, id: topaz\/image-upscale/);
});
