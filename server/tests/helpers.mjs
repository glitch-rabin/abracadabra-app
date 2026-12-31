// Shared by the server checks: start a private copy of the server with free stand-in
// agents, and make small test files. Nothing here touches your real chats or your usage.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { TINY_VIDEO, TINY_SOUND } from "./media.mjs";
import { IN_CHECK, OLD_CONFIG_SETTING, aliasEnv, isSetting, withoutSettings } from "../setup.mjs";
import { launchLink } from "../pass.mjs";

// None of the app's settings reach a check from the shell it was started in: not this process, and nothing it starts.
// (A data folder, a config file or a Keychain tool somebody named for their own use is not a check's to use.)
// What a check sets itself, it sets after this. The mark goes along to every program a check starts: it keeps them
// away from the real Keychain, also where Node's own mark is lost on the way (server/keychain.mjs).
for (const name of Object.keys(process.env)) if (isSetting(name)) delete process.env[name];
process.env[IN_CHECK] = "1";

// A check that loads a part of the server into its own process reads the settings of the shell it runs in.
// Someone who still exports them the old way (to keep the Keychain off, say) must go on being heard.
aliasEnv(process.env);

export const root = path.resolve(import.meta.dirname, "../..");
// The public copy has no list of Kie's prices. There the checks of what agents may spend run on a small made-up one.
// A check of the app without any list names a file that is not there (NO_PRICES).
export const NO_PRICES = "/no/such/list";
export const MADE_UP_PRICES = fs.existsSync(path.join(root, "server/kie-prices.json")) ? {} : { ABRACADABRA_KIE_PRICES: path.join(root, "server/tests/made-up-prices.json") };
Object.assign(process.env, MADE_UP_PRICES);
export const sha1 = (data) => createHash("sha1").update(data).digest("hex");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** A small real PNG picture in one flat colour. */
export function png(width = 4, height = 3, [r, g, b] = [255, 220, 88]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8); // 8 bits per colour, plain RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).fill(Buffer.from([r, g, b]))]);
  const pixels = zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A stand-in agent program. It writes what it is sent to `log`. `models`: "option", "own" or "" (see fake-agent.mjs).
 * `laterModel`: one more model, which it offers from its second session on. `online`: it takes connectors that are online.
 * `status`: like Codex, it answers "/status" by itself with what is left of its plan. `limit`: like Claude, the limit it
 * attaches to an answer. `usage`: "USED/SIZE", how full it says its memory is while it answers. `waitMs`: how long it takes to answer. `asks` and `style`: how it asks for an OK and how it reports a tool call (see fake-agent.mjs).
 * `levels`: its own effort levels ("value:Name:Words, ..."), `levelsSmall`: those of its model "small" ("none": that model has none),
 * `startsAt`: the effort a session starts at, `extra`: one more setting of its own, like Claude's "ultracode" (see fake-agent.mjs).
 * `modelList`: with `models: "option"`, its own models in place of Big 2 and Small 1 ("id=Name, id=Name": a real program's names and number).
 * `keeps`: "resume" or "load": it keeps its sessions across its own restarts and can pick one back up that way.
 * `hasModes`: it has permission modes ("auto" and "careful"); "modes" in the config then maps "ask" and "edit" to them.
 * `ticks`: "N:MS": before it answers it shows a sign of life N times, MS apart.
 */
export function fakeAgent(id, log, { sees = true, models = "", modelList = "", laterModel = "", online = false, status = false, limit = null, usage = "", waitMs = 0, asks = "", style = "", says = "", levels = "", levelsSmall = "", startsAt = "", extra = null, keeps = "", hasModes = false, ticks = "", ...more } = {}) {
  const env = { FAKE_AGENT_LOG: log, FAKE_AGENT_IMAGE: sees ? "1" : "0", FAKE_AGENT_MODELS: models, FAKE_AGENT_MODEL_LIST: modelList, FAKE_AGENT_MODELS_LATER: laterModel, FAKE_AGENT_ONLINE: online ? "1" : "0", FAKE_AGENT_STATUS: status ? "1" : "0", FAKE_AGENT_LIMIT: limit ? JSON.stringify(limit) : "", FAKE_AGENT_USAGE: usage, FAKE_AGENT_WAIT_MS: String(waitMs), FAKE_AGENT_ASKS: asks, FAKE_AGENT_STYLE: style, FAKE_AGENT_SAYS: says, FAKE_AGENT_LEVELS: levels, FAKE_AGENT_LEVELS_SMALL: levelsSmall, FAKE_AGENT_STARTS_AT: startsAt, FAKE_AGENT_SWITCH: extra ? JSON.stringify(extra) : "", FAKE_AGENT_KEEPS: keeps, FAKE_AGENT_MODES: hasModes ? "1" : "0", FAKE_AGENT_TICKS: ticks };
  return { id, name: id[0].toUpperCase() + id.slice(1), kind: "acp", command: process.execPath, args: [path.join(root, "server/tests/fake-agent.mjs")], env, permissions: "always", ...more };
}

/** A stand-in chat model server (OpenAI style). It keeps every request body it gets, and lists `models` as the ones it has. `waitMs`: how long an answer takes. */
export function fakeModelServer(models = ["echo"], { waitMs = 0 } = {}) {
  const requests = [];
  const server = http.createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      setTimeout(() => {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Got it." } }] })}\n\n`);
        res.end("data: [DONE]\n\n");
      }, waitMs);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ requests, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, stop: () => server.close() }));
  });
}

/**
 * A stand-in for the generation service (Kie.ai). It takes a job, says "generating" a few times, then hands back a
 * file: a picture, a video when the model's name says so, or a sound for a voice or a Suno model (Suno's music
 * comes back as two tracks, reported the way Kie reports Suno's results). It keeps every request it gets, and
 * every file that was uploaded to it. `key`: the key it accepts. `control.steps`: how often it says "generating" first.
 * `control.hold`: while true, no job finishes. A prompt "fail: WHY" makes the job fail with that reason; a prompt
 * with "no credits" in it is refused at once. `picture`, `video` and `sound`: the bytes it hands back, or a function
 * that picks them for a job. Nothing here costs anything.
 */
export function fakeKie({ key = "stand-in-key", steps = 1, picture = png(64, 48, [88, 140, 255]), video = TINY_VIDEO, sound = TINY_SOUND } = {}) {
  const calls = [];
  const uploads = [];
  const fetched = []; // every fetch of a finished file: its address, and the key that came with it (there should be none)
  const tasks = new Map();
  // "key" can be changed while it runs (the service then takes another key), and "down" makes it answer like the real one in maintenance.
  const control = { hold: false, steps, credits: 100.5, key, down: false, failing: {} }; // failing: { model: WHY }, every job of that model fails so (like Kie's Topaz route, 5 Dec 2026)
  const send = (res, body, type = "application/json", status = 200) => {
    res.writeHead(status, { "Content-Type": type });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://stand-in");
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const base = `http://127.0.0.1:${server.address().port}`;
      // The files it hands back, and the ones that were uploaded to it, are plain addresses: no key needed.
      if (url.pathname.startsWith("/files/")) {
        fetched.push({ path: url.pathname, auth: req.headers.authorization || "" });
        const task = tasks.get(url.pathname.split("/")[2]);
        const bytes = (what) => (typeof what === "function" ? what(task) : what);
        // A sound whose address has no ending says what it is by its type, unless the words say "no type" too.
        if (task?.sound) return send(res, bytes(sound), url.pathname.endsWith(".wav") ? "audio/wav" : /no type/.test(JSON.stringify(task.input)) ? "application/octet-stream" : "audio/x-wav");
        return task ? send(res, bytes(task.video ? video : picture), task.video ? "video/mp4" : "image/png") : send(res, "gone", "text/plain", 404);
      }
      if (url.pathname.startsWith("/uploads/")) return send(res, typeof picture === "function" ? picture({}) : picture, "image/png");
      const auth = req.headers.authorization || "";
      const body = /json/.test(req.headers["content-type"] || "") && raw.length ? JSON.parse(raw.toString("utf8")) : null;
      calls.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth, body });
      // Like the real one: an error comes with a plain "200" and the real code inside.
      if (control.down) return send(res, { code: 455, msg: "Service is under maintenance" });
      // "key" may be a list: the keys of more than one account.
      if (![].concat(control.key).some((one) => auth === `Bearer ${one}`)) return send(res, { code: 401, msg: "You do not have access permissions" });
      if (url.pathname === "/api/v1/chat/credit") return send(res, { code: 200, msg: "success", data: control.credits });
      if (url.pathname === "/api/file-stream-upload") {
        const text = raw.toString("latin1");
        const name = /name="file"; filename="([^"]*)"/.exec(text)?.[1] || "";
        const from = text.indexOf("\r\n\r\n", text.indexOf('name="file"')) + 4;
        const to = text.indexOf(`\r\n${text.slice(0, text.indexOf("\r\n"))}`, from);
        uploads.push({ name, bytes: raw.subarray(from, to) });
        return send(res, { success: true, code: 200, msg: "File upload successful", data: { success: true, fileName: name, filePath: `kieai/1/abracadabra/${name}`, downloadUrl: `${base}/uploads/${uploads.length}-${encodeURIComponent(name)}`, fileSize: to - from } });
      }
      if (url.pathname === "/api/v1/jobs/createTask") {
        const prompt = String(body?.input?.prompt || "");
        if (/no credits/.test(prompt)) return send(res, { code: 402, msg: "Credits insufficient" });
        const id = `task_${tasks.size + 1}`;
        // A voice and Suno's models hand back sound. What a voice says is in "text", not in "prompt".
        const said = prompt || String(body?.input?.text || "");
        tasks.set(id, { id, model: body.model, input: body.input, looks: 0, video: /video|seedance/.test(body.model), sound: /^(elevenlabs|ai-music-api)\//.test(body.model), suno: /^ai-music-api\//.test(body.model), fails: control.failing[body.model] || /^fail: (.*)$/.exec(said)?.[1] || "" });
        return send(res, { code: 200, msg: "success", data: { taskId: id } });
      }
      if (url.pathname === "/api/v1/jobs/recordInfo") {
        const task = tasks.get(url.searchParams.get("taskId"));
        if (!task) return send(res, { code: 422, msg: "recordInfo is null", data: null });
        task.looks += 1;
        const over = !control.hold && task.looks > control.steps;
        const state = !over ? "generating" : task.fails ? "fail" : "success";
        // Suno's results are reported in their own way: no "resultJson", the tracks stand in data.response.data[].
        // A file whose address has no ending says what it is when it is fetched (a prompt with "no ending" in it).
        const ending = task.sound ? (/no ending/.test(JSON.stringify(task.input)) ? "" : ".wav") : task.video ? ".mp4" : ".png";
        const result = state === "success" && !task.suno ? JSON.stringify({ resultUrls: [`${base}/files/${task.id}/result${ending}`] }) : "";
        const tracks = state === "success" && task.suno ? { response: { data: [1, 2].map((n) => ({ id: `${task.id}-${n}`, audio_url: `${base}/files/${task.id}/track-${n}.wav`, stream_audio_url: `${base}/files/${task.id}/stream-${n}`, image_url: `${base}/files/${task.id}/cover-${n}.png`, duration: 12.5 })) } } : {};
        return send(res, { code: 200, msg: "success", data: { taskId: task.id, model: task.model, state, resultJson: result, ...tracks, failCode: state === "fail" ? "501" : "", failMsg: state === "fail" ? task.fails : "", creditsConsumed: state === "success" ? (task.suno ? 12 : task.sound ? 2 : task.video ? 40 : 4) : 0 } });
      }
      return send(res, { code: 404, msg: "Not found" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ calls, uploads, fetched, tasks, control, base: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() }));
  });
}

/**
 * A stand-in for Higgsfield's own command-line program (server/tests/fake-higgsfield.mjs), and for the place its
 * finished files come from. Nothing here costs anything, and nothing goes online.
 * - install(bin) puts the program, as "higgsfield", into a folder of programs (a check server's stand-in one).
 *   install(bin, "npm") and install(bin, "brew") put it there the way npm and Homebrew do: as a link to a file
 *   in their own folders.
 * - set({ signedIn, version, speaks, workspaces, selected, createSays, listSays, costSays, slow, lingers, credits, hold, steps, broken, wrapped })
 *   changes what the program knows; state() reads it. `workspaces`: the account's workspaces, each { id, name }
 *   (without it: your own one alone). `selected`: the one the program has selected itself (none at first, as
 *   the real program stood right after its sign-in).
 * - asked() gives the words of every start, one list per start; handed() gives each start with the workspace
 *   it was handed in its environment. fetched lists the finished files that were fetched.
 * `layered`: what a job that was asked for an SVG hands back (a picture with layers, as text, or a function that
 *   gives one). `picture` may be a function too: it is handed the address that is fetched.
 * The models are a few of the real ones, worded as the real program words them (seen 24 Nov 2026): what a
 * model takes is a list of params, and how many files a place takes is one of the model's rules.
 */
// Two models as the real program words them (seen 9 Dec 2026, "higgsfield model get ID --json"), for the checks
// that need them: set({ models: [...state().models, HIGGSFIELD_NANO_BANANA_3, HIGGSFIELD_GPT_IMAGE_2_6] }).
// Nano Banana 3 hands back a picture with layers when it is asked for "svg"; GPT Image 2.6 starts at quality "low".
export const HIGGSFIELD_NANO_BANANA_3 = {
  job_type: "nano_banana_3",
  display_name: "Nano Banana 3",
  type: "image",
  params: [
    { name: "aspect_ratio", type: "string", default: "auto", required: false, enum: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "9:16", "16:9", "21:9", "4:1", "1:4", "8:1", "1:8"] },
    { name: "background", type: "string|null", default: "auto", required: false, enum: ["auto", "opaque", "transparent"] },
    { name: "batch_size", type: "integer", default: 1, required: false },
    { name: "enable_image_search", type: "boolean|null", default: null, required: false },
    { name: "enable_web_search", type: "boolean|null", default: null, required: false },
    { name: "image_references", type: "array", default: null, required: false },
    { name: "mask", type: "object|null", default: null, required: false },
    { name: "output_format", type: "string", default: "png", required: false, enum: ["png", "jpg", "webp", "svg"] },
    { name: "prompt", type: "string", default: null, required: true },
    { name: "resolution", type: "string", default: "1k", required: false, enum: ["1k", "2k", "4k", "8k"] },
    { name: "thinking_level", type: "string", default: "medium", required: false, enum: ["minimal", "medium", "high"] },
    { name: "video_references", type: "array", default: null, required: false },
  ],
  rules: [
    { cel: "params.mask == null || size(params.image_references) > 0", message: "mask requires a base image in image_references" },
    { cel: "params.mask == null || size(params.video_references) == 0", message: "video references cannot be combined with a mask" },
    { cel: 'params.background != "transparent" || params.output_format in ["png", "webp"]', message: "transparent background requires PNG or WebP output" },
  ],
};
export const HIGGSFIELD_GPT_IMAGE_2_6 = {
  job_type: "gpt_image_2_6",
  display_name: "GPT Image 2.6",
  type: "image",
  params: [
    { name: "aspect_ratio", type: "string", default: "1:1", required: false, enum: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9", "27:16", "16:27", "9:8", "8:9", "4:5", "5:4"] },
    { name: "background", type: "string|null", default: null, required: false, enum: ["auto", "opaque", "transparent"] },
    { name: "batch_size", type: "integer", default: 1, required: false },
    { name: "frame_count", type: "integer|null", default: null, required: false },
    { name: "frame_duration_ms", type: "integer|null", default: null, required: false },
    { name: "image_references", type: "array", default: null, required: false },
    { name: "output_format", type: "string", default: "png", required: false, enum: ["png", "jpeg", "webp", "gif", "svg"] },
    { name: "prompt", type: "string", default: null, required: true },
    { name: "quality", type: "string", default: "low", required: false, enum: ["auto", "low", "medium", "high", "xhigh", "max"] },
    { name: "resolution", type: "string", default: "1k", required: false, enum: ["1k", "2k", "4k"] },
    { name: "size", type: "string|null", default: null, required: false },
  ],
  rules: [
    { cel: 'params.output_format == "gif" || (params.frame_count == null && params.frame_duration_ms == null)', message: "Frame parameters are only supported for GIF output." },
    { cel: 'params.output_format != "svg" || size(params.image_references) == 0', message: "SVG output is only supported without reference images." },
  ],
};

export function fakeHiggsfield({ signedIn = false, credits = 1234.5, plan = "plus", steps = 1, picture = png(64, 48, [255, 120, 60]), video = TINY_VIDEO, layered = "" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-higgsfield-"));
  const file = path.join(dir, "state.json");
  const ratio = (list, first) => ({ name: "aspect_ratio", required: false, default: first, enum: list });
  const prompt = { name: "prompt", type: "string", default: null, required: true };
  // A place for files: a list of them ("array"), or one frame ("object|null").
  const media = (name) => ({ name, type: /_references$/.test(name) ? "array" : "object|null", default: null, required: false });
  const atMost = (name, most) => ({ cel: `size(params.${name}) <= ${most}`, message: `at most ${most} ${name} are allowed` });
  const models = [
    { job_type: "nano_banana_2", display_name: "Nano Banana Pro", type: "image", params: [ratio(["1:1", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "9:16", "16:9", "21:9"], "1:1"), media("image_references"), prompt, { name: "resolution", required: false, default: "2k", enum: ["1k", "2k", "4k"] }] },
    { job_type: "tripo_text", display_name: "Words Only", type: "image", params: [ratio(["1:1", "16:9"], "1:1"), prompt] }, // one that takes no picture to start from
    { job_type: "kling3_0", display_name: "Kling v3.0", type: "video", params: [ratio(["16:9", "9:16", "1:1"], "16:9"), { name: "duration", required: false, default: 5, type: "integer" }, media("end_image"), prompt, media("start_image")] },
    { job_type: "veo3_1", display_name: "Google Veo 3.1", type: "video", params: [ratio(["16:9", "9:16"], "16:9"), { name: "duration", type: "integer", default: 8, required: false, enum: ["4", "6", "8"] }, prompt, media("start_image")] },
    // A tool: it needs a picture and takes no words. Copied from the real one: the picture is not marked as
    // required, a rule says that there must be exactly one.
    { job_type: "image_background_remover", display_name: "Background Remover", type: "image", params: [media("image_references")], rules: [{ cel: "size(params.image_references) == 1", message: "exactly one image_references entry is required" }] },
    // One that takes everything: a first and a last frame, and references of every kind (how many, where it says).
    // Its rules are copied from the real one: a sum that starts with a place, plain ones, and ones about other things.
    {
      job_type: "seedance_2",
      display_name: "Seedance 2.0",
      type: "video",
      params: [ratio(["16:9", "9:16", "1:1"], "16:9"), { name: "duration", type: "integer", default: 5, required: false, enum: ["5", "10"] }, media("audio_references"), media("end_image"), media("image_references"), prompt, media("start_image"), media("video_references")],
      rules: [
        { cel: "size(params.image_references) + (params.start_image == null ? 0 : 1) + (params.end_image == null ? 0 : 1) <= 9", message: "at most 9 image references are allowed (counting start_image and end_image)" },
        atMost("audio_references", 3),
        { cel: "size(params.image_references) + size(params.video_references) + size(params.audio_references) + (params.start_image == null ? 0 : 1) + (params.end_image == null ? 0 : 1) <= 12", message: "at most 12 reference files are allowed in total across images, videos, and audios (including start_image and end_image)" },
        { cel: "size(params.audio_references) == 0 || size(params.image_references) > 0 || size(params.video_references) > 0 || !(params.start_image == null) || !(params.end_image == null)", message: "audio_references require at least one image, video, start_image, or end_image" },
      ],
    },
  ];
  const fetched = [];
  const server = http.createServer((req, res) => {
    fetched.push({ path: req.url, auth: req.headers.authorization || "" });
    const isVideo = req.url.endsWith(".mp4");
    // A job that was asked for an SVG: the picture with layers the check gave (`layered`: a text, or a function
    // that gives one), served as the real place serves it.
    if (req.url.endsWith(".svg")) {
      res.writeHead(200, { "Content-Type": "image/svg+xml" });
      return res.end(typeof layered === "function" ? layered(req.url) : layered);
    }
    res.writeHead(200, { "Content-Type": isVideo ? "video/mp4" : "image/png" });
    res.end(isVideo ? video : typeof picture === "function" ? picture(req.url) : picture);
  });
  const state = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const read = (name) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  const lines = () => read("asked.txt");
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      fs.writeFileSync(file, JSON.stringify({ signedIn, credits, plan, steps, hold: false, broken: "", wrapped: false, models, jobs: {}, files: `http://127.0.0.1:${server.address().port}` }));
      resolve({
        install: (bin, by = "") => {
          const script = `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, "server/tests/fake-higgsfield.mjs")}" "${dir}" "$@"\n`;
          const link = path.join(bin, "higgsfield");
          const real = { npm: path.join(bin, "../lib/node_modules/@higgsfield/cli/bin/higgsfield.js"), brew: path.join(bin, "../Cellar/higgsfield/1.2.2/bin/higgsfield") }[by];
          fs.mkdirSync(bin, { recursive: true });
          fs.rmSync(link, { force: true });
          if (!real) return fs.writeFileSync(link, script, { mode: 0o755 });
          fs.mkdirSync(path.dirname(real), { recursive: true });
          fs.writeFileSync(real, script, { mode: 0o755 });
          fs.symlinkSync(real, link);
        },
        set: (fields) => fs.writeFileSync(file, JSON.stringify({ ...state(), ...fields })),
        state,
        asked: lines,
        handed: () => read("handed.txt"),
        fetched,
        stop: () => server.close(),
      });
    });
  });
}

/**
 * Start a private server. `agents` is a function so each agent can log into this server's own folder.
 * `prepare`: put stand-in apps and programs into its stand-in home first. `env`: more settings for it.
 * `settings`: your own picks as they were kept before this start (the content of settings.json in its data
 * folder: an object, or a text as it is, for a file that cannot be read).
 */
/**
 * A stand-in for the Mac's Keychain, as the server uses it: a small program that answers the way the Mac's own
 * tool does (server/tests/fake-security.mjs). It reads an item ("find-generic-password -s NAME -w"), takes one
 * away, and in its interactive mode ("-i") takes a new key on its input. Nothing here touches a real Keychain.
 * - set(key, item) puts a key there by hand; an empty one takes it away. get(item) reads it.
 * - asked() gives the words it was started with, one line per start.
 * - typed() gives what was typed into its interactive mode, with every key left out.
 * - broken(true) makes it keep nothing, like a Keychain that refuses to save.
 */
export function fakeKeychain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-keychain-"));
  const file = path.join(dir, "items.json");
  const tool = path.join(dir, "security");
  fs.writeFileSync(file, "{}");
  fs.writeFileSync(tool, `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, "server/tests/fake-security.mjs")}" "${dir}" "$@"\n`, { mode: 0o755 });
  const items = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const lines = (name) => (fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), "utf8").split("\n").filter(Boolean) : []);
  return {
    tool,
    set: (key, item = "abracadabra.kie") => {
      const all = items();
      if (key) all[item] = key;
      else delete all[item];
      fs.writeFileSync(file, JSON.stringify(all));
    },
    get: (item = "abracadabra.kie") => items()[item] || "",
    items,
    asked: () => lines("asked.txt"),
    typed: () => lines("typed.txt"),
    broken: (yes) => (yes ? fs.writeFileSync(path.join(dir, "broken"), "") : fs.rmSync(path.join(dir, "broken"), { force: true })),
  };
}

/**
 * Listen to what a server tells its pages, as a page does (the stream of events at /api/events).
 * heard() gives the events so far, each { type, data }; stop() ends the listening.
 */
export function listen(server) {
  const heard = [];
  let rest = "";
  const req = http.get(`${server.base}/api/events`, { headers: { Cookie: server.pass, "X-Abracadabra-Page": server.pagePass } }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      rest += chunk;
      for (let at = rest.indexOf("\n\n"); at >= 0; at = rest.indexOf("\n\n")) {
        const frame = rest.slice(0, at);
        rest = rest.slice(at + 2);
        const type = /^event: (.*)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (type && data) heard.push({ type, data: JSON.parse(data) });
      }
    });
  });
  req.on("error", () => {}); // the server went away first
  return { heard: () => heard, stop: () => req.destroy() };
}

/**
 * A private server for a check: its own data folder, its own stand-in home, stand-in agents, no Keychain.
 * `legacy: true` starts it as a machine from before the guards (server/setup.mjs): its config file is named
 * the old way and says nothing about them.
 */
// The server answers its owner only (server/pass.mjs). A check is the owner of the servers it starts: what it
// reads from one of them with fetch carries that server's pass by itself, so a check says something about passes
// only where passes are its subject. Mutations still have to name the pass. An empty cookie asks as a stranger,
// and an empty X-Abracadabra-Page asks with the cookie alone.
const owned = new Map(); // a server's address -> { pass, pagePass, home }
const plainFetch = globalThis.fetch;
globalThis.fetch = (address, options = {}) => {
  const from = owned.get(new URL(address instanceof Request ? address.url : String(address)).origin);
  if (!from?.pass) return plainFetch(address, options);
  const headers = new Headers(options.headers || address.headers);
  if (!headers.has("cookie") && /^get$/i.test(options.method || address.method || "GET")) headers.set("cookie", from.pass);
  if (from.pagePass && headers.get("cookie") === from.pass && !headers.has("x-abracadabra-page")) headers.set("x-abracadabra-page", from.pagePass);
  return plainFetch(address, { ...options, headers });
};
/** How a window opens an address of a check's own server: through a launch link, as the app does. Any other address is left as it is. */
export function asOwner(address) {
  const url = new URL(address);
  const from = owned.get(url.origin);
  return from ? launchLink(url.origin, from.home, { to: `${url.pathname}${url.search}${url.hash}` }) : address;
}

export async function startServer({ agents = () => [], config = {}, prepare, env: more = {}, settings, legacy = false } = {}) {
  // A check server never reads the real Keychain: it reads none, or a stand-in.
  if (more.ABRACADABRA_KEYCHAIN !== undefined && more.ABRACADABRA_KEYCHAIN !== "0" && !more.ABRACADABRA_KEY_TOOL) throw new Error("a check server reads the Keychain only through a stand-in: give it ABRACADABRA_KEY_TOOL");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  const home = path.join(dir, "home");
  const port = await freePort();
  const configPath = path.join(dir, "config.json");
  // A stand-in for your own home folder, where the shared memory looks for the notes your AI tools keep.
  // A check server never looks in the real one.
  const userHome = path.join(dir, "mac-home");
  fs.mkdirSync(userHome, { recursive: true });
  // Stand-ins for the Applications folder and for the folders programs are looked up in. A check server
  // never looks at what is installed on the real Mac. `prepare` can put apps and programs there first.
  const apps = path.join(userHome, "Applications");
  const bin = path.join(userHome, "bin");
  prepare?.({ dir, userHome, apps, bin });
  // Most checks are about something else than the two guards a new machine starts with (pages that agents
  // make, the phone's pass): a check server has them off unless the check's own config names them.
  const guards = legacy ? {} : { pagesFromInternet: "always", phone: "wide" };
  fs.writeFileSync(configPath, JSON.stringify({ name: "check", you: "Sam", port, ...guards, ...config, agents: agents(dir) }));
  if (settings !== undefined) {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, "settings.json"), typeof settings === "function" ? JSON.stringify(settings(dir)) : typeof settings === "string" ? settings : JSON.stringify(settings));
  }
  // None of the app's settings come from the shell the checks were started in: only what is named here and
  // by the check itself. So a data folder or a Keychain someone named for their own use is never reached.
  const env = { ...withoutSettings(process.env), ...MADE_UP_PRICES, PORT: String(port), [legacy ? OLD_CONFIG_SETTING : "ABRACADABRA_CONFIG"]: configPath, ABRACADABRA_HOME: home, ABRACADABRA_USER_HOME: userHome, ABRACADABRA_APPS_DIRS: apps, ABRACADABRA_BIN_DIRS: bin, ABRACADABRA_NO_OPEN: "1", ABRACADABRA_TEST_LOOPBACK: "1", ABRACADABRA_PARTS: "all", ABRACADABRA_KEYCHAIN: "0", KIE_API_KEY: "", ZERNIO_API_KEY: "", X_BEARER_TOKEN: "", SCRAPECREATORS_API_KEY: "", ...more };
  const base = `http://127.0.0.1:${port}`;
  let child;
  let output = ""; // what the server wrote, over all its starts
  async function start() {
    child = spawn(process.execPath, [path.join(root, "server/index.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    for (let tries = 0; ; tries++) {
      if (child.exitCode !== null) throw new Error(`the server stopped at once:\n${output}`);
      if (await fetch(`${base}/api/health`).then((res) => res.ok, () => false)) break;
      if (tries > 200) throw new Error(`the server did not come up:\n${output}`);
      await sleep(25);
    }
  }
  async function halt() {
    child.kill("SIGTERM");
    await new Promise((done) => child.once("exit", done));
  }
  await start();

  // A check acts as the app's own page does: it comes in through a launch link, and is handed the page's pass with it.
  const handed = async () => {
    const { headers } = await plainFetch(launchLink(base, home), { redirect: "manual" });
    const pass = headers.get("set-cookie")?.split(";")[0] || "";
    const pagePass = headers.get("location")?.match(/#abra=([a-f0-9]{64})\./)?.[1] || "";
    owned.set(base, { pass, pagePass, home });
    return pass;
  };
  let pass = await handed();
  const json = async (res) => ({ status: res.status, headers: res.headers, body: await res.json().catch(() => null) });
  const get = (url) => fetch(base + url).then(json);
  const post = (url, body = {}) => fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", Cookie: pass }, body: JSON.stringify(body) }).then(json);
  const upload = (room, name, data, headers = {}) =>
    fetch(`${base}/api/rooms/${room}/files`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), Cookie: pass, ...headers }, body: data }).then(json);
  const state = await get("/api/state");

  /** Wait until an agent has answered in a chat, then return its newest answer. */
  async function answerFrom(room, agent, after = 0) {
    for (let tries = 0; tries < 400; tries++) {
      const { body } = await get(`/api/rooms/${room}/messages`);
      const answers = body.filter((m) => m.from === agent);
      const problem = body.find((m) => m.kind === "note" && /could not answer/.test(m.text));
      if (problem) throw new Error(problem.text);
      if (answers.length > after) return answers.at(-1);
      await sleep(25);
    }
    throw new Error(`${agent} did not answer in time`);
  }

  /** Everything a stand-in agent has written down so far: prompts, and settings that were changed. */
  const lines = (log) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
  /** Only the prompts it was sent. */
  const prompts = (log) => lines(log).filter((line) => line.prompt).map((line) => line.prompt);

  return {
    base,
    /** The page's pass, as the cookie that goes with a request that changes something. */
    get pass() {
      return pass;
    },
    get pagePass() {
      return owned.get(base)?.pagePass || "";
    },
    dir,
    home,
    userHome,
    room: state.body.rooms[0].id,
    get,
    post,
    upload,
    answerFrom,
    lines,
    /** What the server wrote into its log so far. */
    said: () => output,
    prompts,
    /** The config file as it is on disk right now, and its text letter for letter. */
    config: () => JSON.parse(fs.readFileSync(configPath, "utf8")),
    configText: () => fs.readFileSync(configPath, "utf8"),
    /** Your own picks as they are kept right now (settings.json in the data folder), or nothing yet. */
    settings: () => (fs.existsSync(path.join(home, "settings.json")) ? JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8")) : null),
    newRoom: async () => (await post("/api/projects", { name: `P${Math.random().toString(36).slice(2, 7)}` }).then(({ body }) => post("/api/rooms", { project: body.id }))).body.id,
    filesOf: (room) => (fs.existsSync(path.join(home, "rooms", room, "files")) ? fs.readdirSync(path.join(home, "rooms", room, "files")) : []),
    /** Stop the server and start it again on the same chats and files, as after a restart of the Mac. */
    restart: async () => {
      await halt();
      await start();
      pass = await handed(); // the desktop's pass is good for one run of the server
    },
    stop: async () => {
      await halt();
      owned.delete(base);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
