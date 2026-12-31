// Higgsfield as a source for the Studio. It works through Higgsfield's own command-line program on this Mac
// ("higgsfield", from npm: @higgsfield/cli), on your Higgsfield sign-in. There is no key here: the program keeps
// its own sign-in, and this app never reads it.
//
// The program is asked for answers a program can read ("--json"):
// - who is signed in:  higgsfield account status
// - its models:        higgsfield model list --image | --video      and for one model: higgsfield model get ID
// - make something:    higgsfield generate create ID --prompt … [--aspect_ratio …] [--duration …]
//                      a flag of its own for each of the model's settings you picked, and for what you added:
//                      --start-image FILE, --end-image FILE, --image FILE (once per picture), --video FILE,
//                      --audio FILE. The program brings each file to Higgsfield itself.
// - look at a job:     higgsfield generate get JOB
// - sign in:           higgsfield auth login   (opens your browser; started in a Terminal window, by you)
// - which one it is:   higgsfield version      ("higgsfield 1.2.2 (…) built …")
//
// SEEN from the real program:
// - 0.1.28, not signed in (21 Nov 2026): the commands and flags above (its help names the media flags --image,
//   --start-image, --end-image, --video, --audio). Every command ends with the number 2 and "Error: Not
//   authenticated." on its error output. Its sign-in was sent away by Higgsfield with a note to update the
//   program (23 Nov 2026).
// - 1.2.2, not signed in (24 Nov 2026): the same commands. "account status", "model list" and the others that
//   need the account end with the number 4 and "Error: No workspace selected." / "Hint: Run: hf workspace set
//   <workspace_id>". Only "workspace list" says what is the matter: it ends with the number 2 and
//   "Error: higgsfield: request failed (no response received)" / "Hint: Run: hf auth login".
// - 1.2.2, signed in (24 Nov 2026): right after the sign-in it had no workspace selected, and said "No workspace
//   selected" just the same. Its list then answers ("workspace list"): [{ id, name, plan_type, credits,
//   is_selected, user_role }]. A workspace handed to it in its environment (HIGGSFIELD_WORKSPACE_ID) counts for
//   that one start and leaves the program's own choice alone. One that is not yours: the number 4 and "Error:
//   Selected workspace was not found or is not available to your account." Its answers with "--json":
//     account status      { credits, email, subscription_plan_type }
//     model list --image  [{ display_name, job_type, type }]
//     model get ID        { display_name, job_type, params: [{ name, type, default, required, enum? }],
//                           rules: [{ cel, message }], type }
//     generate get ID     { id, job_type, status, result_url, params, created_at, … }
//     generate list       a list of such jobs, the newest first
// Its maker's page (github.com/higgsfield-ai/cli, read 24 Nov 2026) says a sign-in that ran out reads
// "Session expired" or "Not authenticated", and gives the three lines that update the program (UPDATE below).
// NOT SEEN, because it would cost credits: what "generate create" answers, and how a job in work or a failed one
// is worded. A new job's number is therefore read in every likely way, and looked up in the program's list of
// recent jobs when the answer holds none (see "start").
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Unreachable } from "./studio-kie.mjs";
import { settingName, choiceName } from "./studio-kie-menu.mjs";
import { placeName } from "../web/studio-fit.js";
import { childEnv } from "./child-env.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });
const SIGN_IN = "higgsfield auth login";
const GET = { line: "npm install -g @higgsfield/cli", by: "Higgsfield" };
// Its maker's own line that updates the program, for each way it gets onto a Mac.
const UPDATE = {
  npm: "npm install -g @higgsfield/cli@latest",
  brew: "brew update && brew upgrade higgsfield",
  script: "curl -fsSL https://raw.githubusercontent.com/higgsfield-ai/cli/main/install.sh | sh",
};
// Higgsfield sent 0.1.28 away when it tried to sign in. Taken from that: nothing before 1.0 signs in any more.
const tooOld = (version) => Number(version.split(".")[0]) < 1;
// What the program says when it reached nobody. "no response received" is how 1.2 words it.
const NO_ANSWER = /dial tcp|no such host|timeout|timed out|connection (refused|reset)|network|no response received|EOF$/i;
const NOT_READY = "Sign in to Higgsfield first. The Studio shows the one step for it.";
const AGAIN = "Higgsfield needs your sign-in again. The Studio shows the one step for it.";
// Several workspaces and none picked. Which one is used decides whose credits are spent: that choice is yours.
const SEVERAL = (count) => `Your Higgsfield account has ${count} workspaces and none is picked. In Terminal, run "higgsfield workspace list", then "higgsfield workspace set" with the id of the one to use. Then press Check again.`;
const LOST = "Higgsfield took the order but gave no number for it.";
// Words that say nothing was ordered: the account, the workspace, or what was asked. (A best reading where the real
// program's words were not seen.) Everything else that goes wrong with an order may hide one that was taken.
const REFUSED = /(not enough|insufficient) credits|no workspace selected|selected workspace was not found|no model with|missing required|invalid value|unknown flag|\bHTTP (400|401|402|403|404|422|429)\b/i;
const PASSING = /\bHTTP (408|429|5\d\d)\b/i; // trouble that passes: worth another look

// The places for what you add, by the program's name for each, with the flag a file goes under. A model has the
// ones the program lists for it. "--image" is the program's short word for "--image-references", and the same
// for videos and sound. `several`: how many it takes where the program gives no number.
const PLACES = [
  { param: "start_image", kind: "picture", role: "start", flag: "--start-image", first: true, several: 1 },
  { param: "end_image", kind: "picture", role: "end", flag: "--end-image", several: 1 },
  { param: "image_references", kind: "picture", role: "reference", flag: "--image", several: 8 },
  { param: "image", kind: "picture", role: "start", flag: "--image", several: 1 },
  { param: "input_image", kind: "picture", role: "start", flag: "--image", several: 1 },
  { param: "video_references", kind: "video", role: "reference", flag: "--video", several: 3 },
  { param: "video", kind: "video", role: "start", flag: "--video", several: 1 },
  { param: "audio_references", kind: "sound", role: "reference", flag: "--audio", several: 3 },
  { param: "audio", kind: "sound", role: "start", flag: "--audio", several: 1 },
];
// What is not one of a model's own settings: the words, the shape, the length, and the places above.
const TAKEN = new Set(["prompt", "aspect_ratio", "duration", ...PLACES.map((place) => place.param)]);

/** The program has no sign-in (any more). */
class NeedsSignIn extends Error {
  never = true; // nothing is ordered without one
}

// ---------------------------------------------------------------- how its answers are read
/** A list, also when the program wraps it in a page of items. */
const listOf = (value) => (Array.isArray(value) ? value : [value?.items, value?.models, value?.data, value?.jobs].find(Array.isArray) || []);
const firstText = (...values) => values.find((value) => typeof value === "string" && value.trim()) || "";
const firstNumber = (...values) => values.find((value) => typeof value === "number" && Number.isFinite(value)) ?? null;

/** Who is signed in: the plan and the credits. The e-mail address stays with the program. */
const accountOf = (said) => ({ plan: firstText(said?.subscription_plan_type, said?.plan_type), credits: firstNumber(said?.credits) });

// The program lists its models by name: "3D Jutsu Angles" comes first, and "Ad Multiplier" for videos. The box
// starts with the first model of a list, so the two everyday ones stand first where the program has them: each
// is made from words alone. The rest keeps the program's own order.
const EVERYDAY = ["nano_banana_pro", "seedance_2_5"];
const everydayFirst = (models) => [...models.filter((model) => EVERYDAY.includes(model.id)), ...models.filter((model) => !EVERYDAY.includes(model.id))];

/** One line of the model list. The program says a model's name, and nothing more about it. */
const modelOf = (said, kind) => ({ id: firstText(said?.job_type), kind, name: firstText(said?.display_name, said?.job_type), about: "" });

/**
 * How many files a place takes, where one of the model's rules says so. The rules are written in the program's
 * own small language. SEEN (24 Nov 2026): "size(params.image_references) <= 14", "size(params.image_references)
 * == 1", "size(params.image_references) >= 2", and sums that start with a place: "size(params.image_references)
 * + (params.start_image == null ? 0 : 1) + … <= 9". For the place a rule starts with: the smallest "at most"
 * counts (`most`), and "== N" or ">= N" alone mean that so many are needed (`least`). A rule that is not read
 * here changes nothing: the program holds it when a job is ordered.
 */
function limitsOf(rules) {
  const limits = new Map();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const [, name, sum, how, number] = /^size\(params\.(\w+)\)( \+ [^|&]*)? (<=|==|>=) (\d+)$/.exec(String(rule?.cel ?? "").trim()) || [];
    if (!name) continue;
    const now = limits.get(name) || { most: Infinity, least: 0 };
    const count = Number(number);
    limits.set(name, { most: how === ">=" ? now.most : Math.min(now.most, count), least: how !== "<=" && !sum ? Math.max(now.least, count) : now.least });
  }
  return limits;
}

/** What one model takes, by the names the program uses for its flags (dashes and underscores are the same to it). */
function paramsOf(said) {
  const limits = limitsOf(said?.rules);
  return (Array.isArray(said?.params) ? said.params : [])
    .map((item) => {
      const name = String(item?.name ?? "").replace(/^--/, "").replace(/-/g, "_");
      const limit = limits.get(name);
      return { name, required: item?.required === true || limit?.least > 0, choices: Array.isArray(item?.enum) ? item.enum : null, start: item?.default, most: Number.isFinite(limit?.most) ? limit.most : null };
    })
    .filter((item) => item.name);
}

/**
 * The number of a new job, from what "generate create" answers. NOT SEEN (it costs credits), so every likely
 * way is read: a list of jobs or one job, with its number under "id" or under "job_id" (a name found inside the
 * program itself), or the numbers alone under "job_ids".
 */
function orderedOf(said) {
  const first = Array.isArray(said) ? said[0] : said?.job || said;
  if (typeof first === "string") return first;
  return firstText(first?.id, first?.job_id, ...[first?.job_ids, first?.ids].map((list) => (Array.isArray(list) ? list[0] : "")));
}

/** What an answer looks like, by its names alone: no value of it is kept. For the log. */
const shapeOf = (value) => (Array.isArray(value) ? value.slice(0, 1).map(shapeOf) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).slice(0, 20).map((key) => [key, shapeOf(value[key])])) : value === null ? "null" : typeof value);

/** A job, as "generate get" shows it. SEEN for a finished one; how one in work or a failed one is worded is a best reading. */
function jobOf(said) {
  const job = Array.isArray(said) ? said[0] : said?.job || said;
  const status = String(job?.status || "").toLowerCase();
  const addresses = [job?.result_url, job?.url, job?.result?.url, ...listOf(job?.results).map((item) => (typeof item === "string" ? item : item?.url)), ...listOf(job?.images).map((item) => (typeof item === "string" ? item : item?.url))].filter((one) => typeof one === "string" && /^https?:\/\//.test(one));
  return {
    id: firstText(job?.id, job?.job_id, job?.uuid),
    state: ["completed", "done", "success", "succeeded"].includes(status) ? "done" : ["failed", "error", "nsfw", "canceled", "cancelled"].includes(status) ? "failed" : "making",
    addresses: [...new Set(addresses)],
    why: firstText(job?.fail_reason, job?.error, job?.message, status === "nsfw" ? "It was held back as not safe to show." : ""),
    credits: firstNumber(job?.credits, job?.cost),
  };
}

/**
 * What the program wrote when it failed: "Error: …" and maybe "Hint: …". Its hints name the program by one of
 * its short names, "hf". Another program on a Mac may answer to that name, so a hint stands here with the
 * program's full name.
 */
function troubleOf(text) {
  const lines = String(text || "").split("\n").map((line) => line.trim()).filter(Boolean);
  const message = (lines.find((line) => /^error:/i.test(line)) || lines[0] || "").replace(/^error:\s*/i, "");
  const hint = (lines.find((line) => /^hint:/i.test(line)) || "").replace(/^hint:\s*/i, "").replace(/\bhf (?=[a-z])/g, "higgsfield ");
  return { message, hint };
}

// ---------------------------------------------------------------- the source
export class HiggsfieldSource {
  id = "higgsfield";
  kind = "higgsfield";
  name = "Higgsfield";
  service = "Higgsfield";
  own = false;
  later = "Higgsfield may still finish it: look at higgsfield.ai.";
  notReady = NOT_READY;
  signIn = SIGN_IN;
  signingIn = false;
  updating = false;

  /** `dirs()`: the folders programs are looked up in. `path()`: the PATH a program gets when it is started. */
  constructor({ dirs, path: searchPath }) {
    this.dirs = dirs;
    this.searchPath = searchPath;
    this.known = { state: "", words: "", plan: "", credits: null, version: "", at: 0 }; // what the program said last
    this.workspace = ""; // the workspace handed to the program with every start, when it has none selected itself
    this.list = null; // its models, once read
    this.details = new Map(); // model id -> what it takes
    this.reading = null;
    this.creating = new Map(); // identical overlapping orders cannot be identified by their prompt
    this.cloudCache = { items: [], at: 0 };
  }

  /** Where the program is on this Mac, or "". */
  program() {
    for (const dir of this.dirs()) {
      const file = path.join(dir, "higgsfield");
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {
        // keep looking
      }
    }
    return "";
  }

  /** Start the program with these words and give what it wrote. A failure is told in the program's own words. */
  #run(words, timeoutMs = 45_000) {
    const program = this.program();
    if (!program) return Promise.reject(Object.assign(failure(400, "Higgsfield's program is not on this Mac."), { never: true }));
    // The workspace goes along in the program's environment: it counts for this one start, and the program's own
    // choice ("workspace set") stays as its user left it.
    const env = { ...childEnv({ program: "higgsfield" }), PATH: this.searchPath(), ...(this.workspace ? { HIGGSFIELD_WORKSPACE_ID: this.workspace } : {}) };
    return new Promise((resolve, reject) => {
      const started = execFile(program, words, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env }, (err, stdout, stderr) => {
        if (!err) return resolve(String(stdout));
        if (err.killed) return reject(new Unreachable("Higgsfield's program gave no answer in time."));
        const { message, hint } = troubleOf(stderr || stdout);
        if (/not authenticated|session expired|unauthori[sz]ed/i.test(message)) return reject(new NeedsSignIn(AGAIN));
        if (NO_ANSWER.test(message)) return reject(Object.assign(new Unreachable("Could not reach Higgsfield. Check the connection, then try again."), { hint, never: /no such host|connection refused/i.test(message) }));
        return reject(Object.assign(new (PASSING.test(message) ? Unreachable : Error)(`Higgsfield said: ${[message || "something went wrong", hint].filter(Boolean).join(" ").replace(/\s+/g, " ").slice(0, 240)}`), { said: message, hint, never: REFUSED.test(message), noWorkspace: /no workspace selected/i.test(message), goneWorkspace: /selected workspace was not found/i.test(message) }));
      });
      // Nothing is ever typed to the program, so its input is closed at once. Left open, the real program was seen
      // to say its error and then stay until it was killed (24 Nov 2026: 21 seconds, against 0.8 with it closed).
      started.stdin?.end();
    });
  }

  /** What the program wrote, read as an answer a program can read. */
  #parsed(text) {
    try {
      return JSON.parse(text.slice(Math.max(0, text.search(/[[{]/))));
    } catch {
      throw new Error("Higgsfield's program answered in a way this app does not know.");
    }
  }

  /**
   * Ask the program for an answer a program can read. When it has no workspace to work in, that is looked into
   * (see #findWorkspace), and the question is asked once more.
   */
  async #ask(words, timeoutMs, live = () => true) {
    const check = () => {
      if (!live()) throw Object.assign(new Error("The Studio was switched off before this was ordered."), { never: true });
    };
    check();
    try {
      return this.#parsed(await this.#run([...words, "--json"], timeoutMs));
    } catch (err) {
      if (!err.noWorkspace && !err.goneWorkspace) throw err;
      // It was turned down for its workspace, so nothing was ordered: also when none is found now.
      check();
      await this.#findWorkspace(err).catch((failed) => {
        throw Object.assign(failed, { never: true });
      });
      check();
      return this.#parsed(await this.#run([...words, "--json"], timeoutMs));
    }
  }

  /**
   * The program has no workspace to work in, or the one it has is not yours (any more). Returns when the
   * question is worth asking again.
   *
   * Since 1.2 the program says "No workspace selected" both when nobody is signed in and when someone is. Its
   * list of workspaces tells the two apart: with nobody signed in, the list fails with the hint to sign in.
   * Signed in with one workspace, there is nothing to choose: that one is handed to the program with every
   * start from here on. With several, the choice is yours and is not made here: it decides whose credits are
   * spent. One you selected in the program itself always counts, and then nothing is handed on.
   */
  async #findWorkspace(err) {
    const had = this.workspace; // one that was handed on already is looked at afresh: a sign-in that ran out reads the same
    this.workspace = "";
    let spaces;
    try {
      spaces = listOf(this.#parsed(await this.#run(["workspace", "list", "--json"], 20_000))).filter((one) => one?.id);
    } catch (failed) {
      if (failed instanceof NeedsSignIn || /auth login/i.test(failed?.hint || "")) throw new NeedsSignIn(AGAIN);
      throw failed instanceof Unreachable ? failed : err; // signed in, and its list was no help: its own words
    }
    if (spaces.some((one) => one.is_selected === true)) return; // the program's own choice: nothing to hand on
    if (spaces.length === 1) this.workspace = String(spaces[0].id);
    else if (spaces.length > 1) throw new Error(SEVERAL(spaces.length));
    else if (!had) throw err; // none at all: its own words
  }

  /** The version the program says it is, like "1.2.2". Empty when it does not say. */
  async #version() {
    for (const words of [["version"], ["--version"]]) {
      const version = /\b(\d+\.\d+\.\d+)\b/.exec(await this.#run(words, 15_000).catch(() => ""))?.[1];
      if (version) return version;
    }
    return "";
  }

  /** The maker's line that updates the program, by how it got onto this Mac: with npm, with Homebrew, or by its own installer. */
  #updateLine() {
    let file = this.program();
    try {
      file = fs.realpathSync(file);
    } catch {
      // as it was found
    }
    return /\/node_modules\/@higgsfield\/cli\//.test(file) ? UPDATE.npm : /\/(Cellar|homebrew|linuxbrew)\//.test(file) ? UPDATE.brew : UPDATE.script;
  }

  /**
   * Ask the program which one it is, who is signed in, and for its models when someone is. Kept for a minute.
   * One that is too old to sign in is asked nothing else: it would only say that nobody is signed in.
   * `fresh`: its lists of models are read again too. Until they are there, the ones from before stay: whoever
   * asks in that moment (a model is picked, the page is drawn) gets those, never an empty list.
   */
  async #read(fresh = false) {
    const none = { words: "", plan: "", credits: null, version: "" };
    if (!this.program()) {
      this.list = null;
      return (this.known = { ...none, state: "missing", words: "Higgsfield's program is not on this Mac.", at: Date.now() });
    }
    const version = await this.#version();
    if (version && tooOld(version)) {
      this.list = null;
      return (this.known = { ...none, state: "old", words: `The one on this Mac is version ${version}. Higgsfield no longer lets it sign in.`, version, at: Date.now() });
    }
    try {
      const account = accountOf(await this.#ask(["account", "status"]));
      if (fresh || !this.list) {
        const [pictures, videos] = await Promise.all([this.#ask(["model", "list", "--image"]), this.#ask(["model", "list", "--video"])]);
        const named = (list, kind) => everydayFirst(listOf(list).map((item) => modelOf(item, kind)).filter((model) => model.id));
        this.list = [...named(pictures, "picture"), ...named(videos, "video")]; // in one step, with what was known about each
        this.details.clear();
      }
      this.known = { state: "ready", words: "", ...account, version, at: Date.now() };
    } catch (err) {
      this.list = null;
      this.known = err instanceof NeedsSignIn ? { ...none, state: "sign-in", version, at: Date.now() } : { ...none, state: "trouble", away: err instanceof Unreachable, words: String(err.message).replace(/^Higgsfield said: /, "Higgsfield's program said: "), version, at: Date.now() };
    }
    return this.known;
  }

  /**
   * An order without a number can only be matched to one new job of this model with the same words.
   * The list may lag, but an older result, a missing timestamp or an ambiguous match cannot identify it.
   */
  async #newest(type, prompt, sent, live) {
    for (let looks = 0; looks < 3; looks++) {
      if (looks) await new Promise((done) => setTimeout(done, 1000));
      if (!live()) return "";
      const jobs = listOf(await this.#ask(["generate", "list", "--size", "10"], undefined, live).catch(() => []));
      if (!live()) return "";
      const candidates = jobs.filter((job) => job?.job_type === type && (job.params?.prompt || "") === (prompt || "") && !(Date.parse(job.created_at) < sent));
      if (candidates.length > 1) return "";
      if (candidates.length === 1) {
        const [mine] = candidates;
        const created = Date.parse(mine.created_at);
        return created >= sent && created <= Date.now() && typeof mine.id === "string" ? mine.id : "";
      }
    }
    return "";
  }

  /**
   * What is known about the program. `fresh`: ask it now. Otherwise what it said in the last minute counts.
   * `again`: you asked to look again. Then the workspaces are looked at afresh too: one you picked in the
   * program itself since then is the one that counts.
   */
  async state({ fresh = false, again = false } = {}) {
    if (again) this.workspace = "";
    if (fresh || !this.known.state || Date.now() - this.known.at > 60_000 || (this.known.state === "missing") !== !this.program()) {
      this.reading ||= this.#read(fresh).finally(() => (this.reading = null));
      await this.reading;
    }
    return this.known.state;
  }

  async ready() {
    return (await this.state()) === "ready";
  }

  async credits() {
    const state = await this.state({ fresh: this.known.state === "ready" && Date.now() - this.known.at > 5_000 });
    if (state === "sign-in") throw failure(401, NOT_READY);
    if (state !== "ready") throw failure(400, this.known.words || NOT_READY);
    return this.known.credits;
  }

  /** The line of the model list for the page: what it takes is read when it is picked. */
  models() {
    return (this.list || []).map((model) => ({ ...model, known: false }));
  }

  /**
   * One model with what it takes: its own shapes, lengths and settings, and its places for what you add.
   * `modes` says what it takes when it is made from words alone and with things added, each null when it is
   * not made that way. `flags`: the program's flag for each place.
   */
  async model(id, kind) {
    if (!(await this.ready())) return null;
    const listed = (this.list || []).find((one) => one.id === id && (!kind || one.kind === kind));
    if (!listed) return null;
    if (!this.details.has(id)) {
      const params = paramsOf(await this.#ask(["model", "get", id]));
      const by = (name) => params.find((param) => param.name === name);
      const shapes = (by("aspect_ratio")?.choices || []).map(String).filter((shape) => /^\d+:\d+$/.test(shape));
      const length = by("duration");
      const seconds = length ? (length.choices ? length.choices.map(Number).filter(Number.isFinite) : Number.isFinite(Number(length.start)) ? [Number(length.start)] : []) : [];
      // Its places for what you add: the ones the program lists for it, pictures first, then video, then sound.
      const places = PLACES.filter((one) => by(one.param)).map((one) => {
        const most = Math.max(1, by(one.param).most ?? one.several);
        return { id: one.param, kind: one.kind, role: one.role, name: placeName({ ...one, most }), most, need: by(one.param).required === true, about: "", maxMB: 0 };
      });
      // The model's own settings: everything else the program lists a few choices for. Each starts where the
      // program starts it; where the program names no start, "Auto" leaves it to the program.
      const settings = params
        .filter((param) => !TAKEN.has(param.name) && Array.isArray(param.choices) && param.choices.length > 1 && param.choices.length <= 12)
        .map((param) => {
          const choices = param.choices.map((value) => ({ id: String(value), name: choiceName(value) }));
          const start = choices.some((choice) => choice.id === String(param.start ?? "")) ? String(param.start) : param.required ? choices[0].id : "";
          return { id: param.name, name: settingName(param.name), about: "", switch: false, start, choices: start === "" ? [{ id: "", name: "Auto" }, ...choices] : choices };
        });
      const ownShape = String(by("aspect_ratio")?.start ?? "");
      // Words, where the program lists them for the model: a tool that works on a picture alone takes none.
      const words = !by("prompt") ? "" : by("prompt").required === false ? "optional" : "required";
      const takes = { words, shapes, shape: shapes.includes(ownShape) ? ownShape : shapes[0] || "", decides: false, seconds, second: seconds.includes(Number(length?.start)) ? Number(length.start) : seconds[0] || 0, settings, places };
      // From words alone where it takes words and needs nothing added: then the words are all there is. With
      // things added where it has a place for something.
      const modes = { words: !words || places.some((one) => one.need) ? null : { ...takes, words: "required" }, picture: places.length ? takes : null };
      // What the model needs and this app has no way to give: a needed setting without a few choices to pick
      // from, or a needed file under a name this app has no place for. Said before anything is ordered.
      const beyond = params.filter((param) => param.required && !TAKEN.has(param.name) && !settings.some((one) => one.id === param.name)).map((param) => param.name);
      const cannot = beyond.length ? `${listed.name} needs something this app cannot set yet (${beyond.join(", ")}). Use it at higgsfield.ai for now.` : "";
      // A needed setting goes along with every order: where it starts, when you picked nothing. The program refuses
      // an order without it.
      const must = new Map(settings.filter((one) => by(one.id).required).map((one) => [one.id, one.start]));
      this.details.set(id, { modes, flags: new Map(PLACES.map((one) => [one.param, one.flag])), has: new Set(params.map((param) => param.name)), must, ...(cannot ? { cannot } : {}) });
    }
    return { ...listed, known: true, ...this.details.get(id) };
  }

  /** What the page is told about one model when it is picked. */
  async modelView(id) {
    const model = await this.model(id);
    if (!model) return null;
    const { modes } = model;
    return { id: model.id, kind: model.kind, name: model.name, about: model.about, known: true, from: modes.words && modes.picture ? "both" : modes.picture ? "picture" : "words", modes, ...(model.cannot ? { cannot: model.cannot } : {}) };
  }

  /** When the program is too old to sign in: its maker's line that updates it. Otherwise nothing. */
  async update() {
    return (await this.state()) === "old" ? { line: this.#updateLine(), by: "Higgsfield" } : null;
  }

  async view() {
    const state = await this.state();
    const update = await this.update();
    return { id: this.id, kind: this.kind, name: this.name, own: false, state, words: this.known.words, plan: this.known.plan, signIn: SIGN_IN, signingIn: this.signingIn, updating: this.updating, ...(state === "missing" ? { get: GET } : {}), ...(update ? { update } : {}), models: state === "ready" ? this.models() : [] };
  }

  /** What an order says to the program besides its files: the words, the shape, the length, and the model's own settings. */
  #said(job, model) {
    const words = [];
    if (job.prompt && model.has.has("prompt")) words.push("--prompt", job.prompt);
    if (job.shape && model.has.has("aspect_ratio")) words.push("--aspect_ratio", job.shape);
    if (job.seconds && model.has.has("duration")) words.push("--duration", String(job.seconds));
    const picked = job.settings || {};
    for (const [name, value] of Object.entries(picked)) if (model.has.has(name)) words.push(`--${name}`, String(value));
    for (const [name, value] of model.must) if (!(name in picked)) words.push(`--${name}`, value); // needed, and you picked nothing: where it starts
    return words;
  }

  /**
   * What an order would cost, in credits: the program's own estimate ("generate cost": it creates no job).
   * Asked with what the order would say and without its files: the program would send those to Higgsfield just
   * to name a price. Gives nothing when the program does not say.
   */
  async cost(job) {
    const model = await this.model(job.model, job.kind).catch(() => null);
    if (!model) return null;
    const said = await this.#ask(["generate", "cost", model.id, ...this.#said(job, model)], 12_000).catch(() => null);
    return firstNumber(said?.credits);
  }

  /** Recent finished assets in the user's Higgsfield workspace (via `higgsfield generate list --json`). */
  async library({ limit = 30, fresh = false } = {}) {
    if (!(await this.ready())) throw this.known.state === "sign-in" ? new NeedsSignIn(AGAIN) : failure(400, this.known.words || NOT_READY);
    const size = Math.min(Math.max(Number(limit) || 30, 1), 60);
    if (!fresh && this.cloudCache.items.length && Date.now() - this.cloudCache.at < 60_000) {
      return this.cloudCache.items.slice(0, size);
    }
    const raw = listOf(await this.#ask(["generate", "list", "--size", String(size)], 25_000));
    const modelMap = new Map((this.list || []).map((m) => [m.id, m]));
    const items = [];
    for (const entry of raw) {
      const parsed = jobOf(entry);
      if (parsed.state !== "done" || !parsed.addresses.length) continue;
      const modelId = firstText(entry?.job_type, entry?.model, entry?.model_id);
      const known = modelMap.get(modelId);
      const url = parsed.addresses[0];
      const kind = known?.kind || (/\.(mp4|mov|webm)(?:[?#]|$)/i.test(url) ? "video" : /\.(mp3|wav|m4a)(?:[?#]|$)/i.test(url) ? "sound" : "picture");
      items.push({
        id: parsed.id || url,
        source: this.id,
        sourceName: this.name,
        kind,
        model: modelId,
        modelName: known?.name || modelId || "Higgsfield",
        prompt: firstText(entry?.params?.prompt, entry?.prompt),
        url,
        createdAt: firstText(entry?.created_at, entry?.updated_at),
      });
    }
    this.cloudCache = { items, at: Date.now() };
    return items.slice(0, size);
  }

  /** Fetch one finished asset from its HTTPS result URL without sending any local credentials. */
  async fetchAsset(address) {
    let parsed;
    try {
      parsed = new URL(String(address || ""));
    } catch {
      throw failure(400, "Invalid asset URL.");
    }
    if (parsed.protocol !== "https:") throw failure(400, "Only HTTPS asset URLs can be pulled.");
    const res = await fetch(parsed.href, { signal: AbortSignal.timeout(120_000) }).catch(() => null);
    if (!res?.ok) throw failure(502, "Could not download that asset from Higgsfield.");
    return { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") || "" };
  }

  /** One go at a job. */
  async open() {
    if (!(await this.ready())) throw this.known.state === "sign-in" ? new NeedsSignIn(AGAIN) : new (this.known.away ? Unreachable : Error)(this.known.words || NOT_READY);
    return {
      /**
       * Order it. What was added is handed to the program as files, each under the flag of its place: the
       * program brings them to Higgsfield itself. `live()` says whether the job is still wanted, `out()` is
       * told right before the order goes out.
       */
      start: async (job, model, live = () => true, out = () => {}, bill = () => {}) => {
        if (!live()) return "";
        const words = ["generate", "create", model.id, ...this.#said(job, model)];
        for (const thing of job.given || []) {
          const flag = model.flags.get(thing.place); // an order keeps the place of each thing
          if (flag) words.push(flag, thing.file);
        }
        // The job's number: from the program's answer, or else from its list of recent jobs. Without a number
        // the job cannot be followed. It is never ordered a second time: Higgsfield may be making it already.
        const key = JSON.stringify([model.id, job.prompt || ""]);
        const pending = this.creating.get(key) || { count: 0, ambiguous: false };
        if (pending.count++) pending.ambiguous = true;
        this.creating.set(key, pending);
        try {
          out();
          const sent = Date.now();
          const said = await this.#ask(words, 300_000, live);
          bill(jobOf(said));
          let id = orderedOf(said);
          if (!id) {
            console.error(`Higgsfield answered a new order without a job number this app can read. What it looked like: ${JSON.stringify(shapeOf(said))}`);
            id = await this.#newest(model.id, job.prompt, sent, () => live() && !pending.ambiguous);
          }
          if (!id) throw new Error(LOST);
          return id;
        } finally {
          if (--pending.count === 0) this.creating.delete(key);
        }
      },
      look: async (task) => jobOf(await this.#ask(["generate", "get", task])),
      /** A finished file is a plain address: nothing of yours goes with the request. */
      result: async (address) => {
        const got = await fetch(address, { signal: AbortSignal.timeout(300_000) })
          .then(async (res) => res.ok && { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") || "" })
          .catch(() => {
            throw new Unreachable("Could not reach Higgsfield. Check the connection, then try again.");
          });
        if (!got) throw new Error("Higgsfield finished it, but the file could not be fetched. It is in your Higgsfield library.");
        return got;
      },
      /** A sign-in that ran out is remembered at once. Says whether the source changed. */
      failed: (err) => {
        if (!(err instanceof NeedsSignIn)) return false;
        this.list = null;
        this.known = { ...this.known, state: "sign-in", words: "", plan: "", credits: null, at: Date.now() };
        return true;
      },
    };
  }
}
