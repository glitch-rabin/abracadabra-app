// A stand-in for Higgsfield's own command-line program ("higgsfield"), for the checks. Nothing is spent and
// nothing goes online: what it "makes" is a file the check's own small file server hands out.
//
// What is SEEN from the real program and copied here exactly:
// - 0.1.28, not signed in (21 Nov 2026): every command that needs the account ends with the number 2 and says
//   "Error: Not authenticated." / "Hint: Run: hf auth login" on its error output.
// - 1.2.2, not signed in (24 Nov 2026): see "Not signed in" below.
// - 1.2.2, signed in (24 Nov 2026), each asked with "--json":
//     workspace list       [{ id, name, plan_type, credits, is_selected, user_role }]   (name is null for your own)
//     workspace status     that one workspace; without one, the words "No workspace selected." and the number 0
//     account status       { credits, email, subscription_plan_type }
//     model list --image   [{ display_name, job_type, type }]
//     model get ID         { display_name, job_type, params: [{ name, type, default, required, enum? }],
//                            rules: [{ cel, message }], type }
//     generate get ID      { created_at, display_name, id, job_type, min_result_url, params, result_url, status }
//     generate cost ID …   { credits }: an estimate, "without creating a job" (asked with a model and its words)
//     generate list        a list of such jobs, the newest first
//   A workspace is the one the program has selected itself ("workspace set ID"), or the one handed to it in its
//   environment (HIGGSFIELD_WORKSPACE_ID). Without one, every command that needs the account ends with the
//   number 4 and "Error: No workspace selected." / "Hint: Run: hf workspace set <workspace_id>". One that is
//   not yours ends with the number 4 and "Error: Selected workspace was not found or is not available to your
//   account." A job that does not exist: the number 3 and "Error: Job not found". A model that does not exist:
//   the number 4 and 'Error: No model with job_type "ID".'
// What is NOT seen, because it would cost credits: what "generate create" answers, how a job that is still being
// made or that failed is worded, and how a broken rule of a model is told. For the first, a check picks one of
// several ways the program may answer ("createSays"): the app has to find its job with every one of them.
//
// Its state lives in a file in its own folder (state.json): whether it is signed in, the workspaces, the
// credits, the models, the jobs, and how many looks a job takes. Every start is written down with its words
// (asked.txt), and with the workspace it was handed (handed.txt).
import fs from "node:fs";
import path from "node:path";

const [dir, ...words] = process.argv.slice(2);
const file = path.join(dir, "state.json");
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const handed = process.env.HIGGSFIELD_WORKSPACE_ID || "";
fs.appendFileSync(path.join(dir, "asked.txt"), `${JSON.stringify(words)}\n`);
fs.appendFileSync(path.join(dir, "handed.txt"), `${JSON.stringify({ words, workspace: handed })}\n`);

const json = words.includes("--json");
const args = words.filter((word) => word !== "--json" && word !== "--no-color");
const [group, action, ...rest] = args;
const print = (value) => process.stdout.write(`${json ? JSON.stringify(value) : String(value)}\n`);
const fail = (message, hint, code = 1) => {
  process.stderr.write(`Error: ${message}\n${hint ? `Hint: ${hint}\n` : ""}`);
  // SEEN from the real program (24 Nov 2026): after some failures it says its error and then stays until its
  // input is closed. With "lingers" the stand-in does the same after every failure.
  if (state.lingers) {
    try {
      while (fs.readSync(0, Buffer.alloc(64)) > 0);
    } catch {
      // no input to wait on
    }
  }
  process.exit(code);
};
/** The flags after the model's name: "--name value", and "--name-with-dashes" is the same as "--name_with_dashes". */
function flags(list) {
  const out = {};
  for (let at = 0; at < list.length; at++) {
    if (!list[at].startsWith("--")) continue;
    const plain = list[at].slice(2).replace(/-/g, "_");
    // Like the real one: "--image" is short for "--image-references", and the same for videos and sound.
    const name = { image: "image_references", video: "video_references", audio: "audio_references" }[plain] || plain;
    const value = list[at + 1] !== undefined && !list[at + 1].startsWith("--") ? list[++at] : true;
    out[name] = name in out ? [].concat(out[name], value) : value;
  }
  return out;
}

// The version it says it is. SEEN from the real program (24 Nov 2026), with and without "--json":
//   higgsfield 1.2.2 (53301eadf7311fc6a6a4c024cf4aff432028e974) built 2026-10-16T23:42:35Z
const version = state.version || "1.2.2";
const old = Number(version.split(".")[0]) < 1;
if (group === "version") {
  process.stdout.write(`higgsfield ${version} (0000000000000000000000000000000000000000) built 2026-10-16T23:42:35Z\n`);
  process.exit(0);
}
if (group === "auth" && action === "login") {
  // The real one opens the browser and waits for your yes. Here the check says yes by setting "signedIn" itself.
  process.stdout.write("Open this page in your browser to sign in.\n");
  process.exit(0);
}
if (state.broken) fail(state.broken, "", 1); // any other trouble the program reports: no connection, its service is down
// Not signed in. SEEN from the real programs, each on its error output:
// - 0.1.28 (21 Nov 2026): every command ends with the number 2 and "Error: Not authenticated." / "Hint: Run: hf auth login"
// - 1.2.2 (24 Nov 2026): "account status" and "model list" end with the number 4 and
//     "Error: No workspace selected." / "Hint: Run: hf workspace set <workspace_id>"
//   while "workspace list" ends with the number 2 and
//     "Error: higgsfield: request failed (no response received)" / "Hint: Run: hf auth login"
//   and "workspace status" prints "No workspace selected." and ends well.
if (!state.signedIn) {
  if (old || state.speaks === "old") fail("Not authenticated.", "Run: hf auth login", 2);
  // A sign-in that ran out. NOT SEEN: its maker's page names the words, "Session expired" or "Not authenticated".
  if (state.speaks === "expired") fail("Session expired.", "Run: hf auth login", 2);
  if (group === "workspace" && action === "status") {
    process.stdout.write("No workspace selected.\n");
    process.exit(0);
  }
  if (group === "workspace") fail("higgsfield: request failed (no response received)", "Run: hf auth login", 2);
  fail("No workspace selected.", "Run: hf workspace set <workspace_id>", 4);
}

// Signed in. The workspaces of the account: your own one alone, unless the check gives others. None is selected
// until the program is told ("workspace set"), or one is handed to it in its environment: that is how the real
// program stood right after its sign-in (24 Nov 2026).
const OWN = "0b1c2d3e-4f50-4a61-8b72-00000000a001";
const spaces = (state.workspaces || [{ id: OWN, name: null }]).map((one) => ({ plan_type: state.plan, credits: state.credits, user_role: "owner", ...one }));
const chosen = handed || state.selected || "";
const space = spaces.find((one) => one.id === chosen);
const shown = (one) => ({ id: one.id, name: one.name ?? null, plan_type: one.plan_type, credits: one.credits, is_selected: one.id === chosen, user_role: one.user_role });
const NOT_YOURS = ["Selected workspace was not found or is not available to your account.", "Run: hf workspace list, then hf workspace set <workspace_id>. To use your personal account, run: hf workspace unset"];
if (group === "workspace") {
  if (action === "list") print(spaces.map(shown));
  else if (action === "status") space ? print(shown(space)) : process.stdout.write("No workspace selected.\n");
  else if (action === "set") {
    if (!spaces.some((one) => one.id === rest[0])) fail(...NOT_YOURS, 4);
    state.selected = rest[0];
    save();
    process.stdout.write(`Selected workspace: ${rest[0]}\n`);
  } else if (action === "unset") {
    state.selected = "";
    save();
    process.stdout.write("Workspace unset.\n");
  } else fail(`unknown command "${args.join(" ")}" for "higgsfield"`);
  process.exit(0);
}
if (!chosen) fail("No workspace selected.", "Run: hf workspace set <workspace_id>", 4);
if (!space) fail(...NOT_YOURS, 4);

/** A job as the program shows it. */
const jobView = (job) => {
  const status = !job.over ? "in_progress" : job.fails ? "failed" : "completed";
  return { created_at: job.created_at, display_name: job.display_name, id: job.id, job_type: job.job_type, min_result_url: null, params: job.params, result_url: status === "completed" ? `${state.files}/hf/${job.id}.${job.video ? "mp4" : job.params?.output_format === "svg" ? "svg" : "png"}` : null, status, ...(status === "failed" ? { fail_reason: job.fails } : {}) };
};
const modelOf = (id) => state.models.find((one) => one.job_type === id) || fail(`No model with job_type "${id}".`, "", 4);

if (group === "account" && action === "status") {
  print({ credits: space.credits, email: "you@example.com", subscription_plan_type: space.plan_type });
} else if (group === "model" && action === "list") {
  // The real program takes about half a second for a list. A check that needs that moment asks for it ("slow").
  if (state.slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, state.slow);
  const kind = rest.includes("--image") ? "image" : rest.includes("--video") ? "video" : "";
  const list = state.models.filter((model) => !kind || model.type === kind).map((model) => ({ display_name: model.display_name, job_type: model.job_type, type: model.type }));
  print(state.wrapped ? { items: list, next_cursor: null } : list);
} else if (group === "model" && action === "get") {
  const model = modelOf(rest[0]);
  print({ display_name: model.display_name, job_type: model.job_type, params: model.params, rules: model.rules || [], type: model.type });
} else if (group === "generate" && action === "create") {
  const model = modelOf(rest[0]);
  const given = flags(rest.slice(1));
  for (const param of model.params) {
    if (param.required && given[param.name] === undefined) fail(`missing required flag --${param.name}`);
    if (param.enum && given[param.name] !== undefined && !param.enum.map(String).includes(String(given[param.name]))) fail(`invalid value "${given[param.name]}" for --${param.name}`);
  }
  for (const name of Object.keys(given)) if (!model.params.some((param) => param.name === name)) fail(`unknown flag: --${name}`);
  for (const name of ["image_references", "start_image", "end_image", "video_references", "audio_references"]) for (const one of [].concat(given[name] ?? [])) if (typeof one === "string" && one.includes("/") && !fs.existsSync(one)) fail(`cannot read ${one}`);
  // The model's own rules, where they are one of the two plain kinds: so many files, or at most so many.
  for (const rule of model.rules || []) {
    const [, name, how, number] = /^size\(params\.(\w+)\) (==|<=) (\d+)$/.exec(rule.cel) || [];
    if (!name) continue;
    const count = [].concat(given[name] ?? []).length;
    if (how === "==" ? count !== Number(number) : count > Number(number)) fail(rule.message);
  }
  if (/no credits/.test(String(given.prompt))) fail("Not enough credits.", "Top up at higgsfield.ai");
  const id = `job_${Object.keys(state.jobs).length + 1}`;
  state.jobs[id] = { id, job_type: model.job_type, display_name: model.display_name, created_at: new Date().toISOString(), params: given, looks: 0, over: false, video: model.type === "video", fails: /^fail: (.*)$/.exec(String(given.prompt))?.[1] || "" };
  save();
  // NOT SEEN: what the real program answers here. The check picks one of the ways it may.
  const says = state.createSays || "jobs";
  if (says === "jobs") print([{ id, job_type: model.job_type, status: "queued" }]); // a list of the new jobs
  else if (says === "job_id") print([{ created_at: Date.now() / 1000, job_id: id, job_set_id: `set_${id}`, status: "queued" }]); // the names found inside the program itself
  else if (says === "ids") print({ job_ids: [id] }); // their numbers alone
  else print({ accepted: true }); // nothing the app can read a number from
} else if (group === "generate" && action === "cost") {
  // What an order would cost, without creating a job. SEEN: { credits: 2 } for a picture with the words "test".
  // The numbers here are the stand-in's own: 2 credits for a picture (4 at 4k), 6 for a second of video.
  const model = modelOf(rest[0]);
  const given = flags(rest.slice(1));
  if (state.costSays === "no") fail("no estimate for this model", "", 1);
  print({ credits: model.type === "video" ? 6 * (Number(given.duration) || 5) : given.resolution === "4k" ? 4 : 2 });
} else if (group === "generate" && action === "get") {
  const job = state.jobs[rest[0]];
  if (!job) fail("Job not found", "", 3);
  job.looks += 1;
  job.over = !state.hold && job.looks > state.steps;
  save();
  print(jobView(job));
} else if (group === "generate" && action === "list") {
  const size = rest.includes("--size") ? Number(rest[rest.indexOf("--size") + 1]) || 20 : 20;
  // The check's ways to make the list hard to read a new job from ("listSays"): "nothing" is an empty list,
  // "without the newest" does not show the job that was just ordered yet, and "stranger first" has a newer
  // job before it that was ordered somewhere else.
  const jobs = Object.values(state.jobs).reverse().map(jobView);
  const stranger = { created_at: new Date().toISOString(), display_name: "Someone else's", id: "job_of_a_stranger", job_type: "a_model_of_a_stranger", min_result_url: null, params: { prompt: "words of a stranger" }, result_url: null, status: "in_progress" };
  const list = state.listSays === "nothing" ? [] : state.listSays === "without the newest" ? jobs.slice(1) : state.listSays === "stranger first" ? [stranger, ...jobs] : jobs;
  print(list.slice(0, size));
} else {
  fail(`unknown command "${args.join(" ")}" for "higgsfield"`);
}
