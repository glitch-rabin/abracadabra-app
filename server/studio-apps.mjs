// Project-scoped file exchange with a small catalog of known Mac apps. Only the explicit handoff action
// opens an application. Discovery checks the bundle plist and import reads only that handoff's working copy.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { cleanName, describe } from "./files.mjs";
import { writeWhole } from "./write.mjs";
import { childEnv } from "./child-env.mjs";

const execute = promisify(execFile);
const fail = (status, message) => Object.assign(new Error(message), { status });
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const formats = ["png", "jpg", "jpeg"];
const known = [
  { id: "preview", name: "Preview", bundle: ["com.apple.Preview"], names: ["Preview.app"] },
  { id: "photoshop", name: "Adobe Photoshop", bundle: ["com.adobe.Photoshop"], names: ["Adobe Photoshop.app"] },
  { id: "pixelmator-pro", name: "Pixelmator Pro", bundle: ["com.pixelmatorteam.pixelmator.x", "com.apple.pixelmator"], names: ["Pixelmator Pro.app", "Pixelmator Pro Creator Studio.app"] },
];
const findApp = (id) => {
  const app = known.find((item) => item.id === id);
  if (!app) throw fail(404, "Studio does not have a file handoff for that app.");
  return app;
};
const statePath = (project) => path.join(project.dir, "studio-apps.json");
const persist = (project, state) => writeWhole(statePath(project), JSON.stringify(state));
function readState(project) {
  try {
    return JSON.parse(fs.readFileSync(statePath(project), "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return { enabled: [], handoffs: [] };
  }
}

function where(app, roots) {
  for (const dir of roots) {
    if (!fs.existsSync(dir)) continue;
    const candidates = app.names.map((name) => path.join(dir, name));
    // Adobe's versioned installation normally nests its app one level deep.
    if (app.id === "photoshop") {
      let names;
      try { names = fs.readdirSync(dir).filter((name) => /^Adobe Photoshop(?: \d{4})?(?:\.app)?$/.test(name)).sort().reverse(); }
      catch { continue; }
      for (const name of names) candidates.push(name.endsWith(".app") ? path.join(dir, name) : path.join(dir, name, name + ".app"));
    }
    for (const candidate of candidates) {
      try {
        const real = fs.realpathSync(candidate);
        if (!real.startsWith(fs.realpathSync(dir) + path.sep)) continue;
        const info = path.join(real, "Contents", "Info.plist");
        const bundle = execFileSync("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", info], { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }).trim();
        if (app.bundle.includes(bundle)) return real;
      } catch { /* unrecognized or unavailable app */ }
    }
  }
  return "";
}

function imageBytes(file, limit) {
  if (fs.statSync(file).size > limit) throw fail(413, "The picture is too large for this Studio project.");
  const bytes = fs.readFileSync(file);
  const image = describe(bytes, file);
  const ext = path.extname(file).toLowerCase();
  const end = image.ext === ".png" ? bytes.subarray(-8, -4).toString("ascii") === "IEND" : bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  if (!image.w || !image.h || !end || (image.ext === ".png" ? ext !== ".png" : image.ext !== ".jpg" || ![".jpeg", ".jpg"].includes(ext))) {
    throw fail(415, "Save the working picture as a complete PNG or JPEG in its original format.");
  }
  return bytes;
}

function copyDir(root, id) {
  let dir = root;
  for (const name of ["studio", "refs", "app-handoffs", id]) {
    dir = path.join(dir, name);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    if (!fs.lstatSync(dir).isDirectory()) throw fail(400, "The working-copy folder must stay within the project.");
  }
  return dir;
}

export class StudioApps {
  constructor({ store, studio, userHome, limit }) {
    this.store = store;
    this.studio = studio;
    this.limit = limit;
    this.opening = new Set();
    this.roots = process.env.ABRACADABRA_APPS_DIRS !== undefined
      ? process.env.ABRACADABRA_APPS_DIRS.split(":").filter(Boolean)
      : ["/System/Applications", "/Applications", path.join(userHome, "Applications")];
  }

  #view(project, handoff) {
    const root = this.store.folderOf(project);
    const full = (file) => {
      if (!file) return "";
      const joined = path.join(root, file);
      return joined.startsWith(os.homedir() + path.sep) ? "~" + joined.slice(os.homedir().length) : joined;
    };
    const interrupted = handoff.state === "opening" && !this.opening.has(handoff.id);
    return {
      id: handoff.id, app: handoff.app, appName: findApp(handoff.app).name, source: full(handoff.source),
      workingFile: full(handoff.workingFile), state: interrupted ? "failed" : handoff.state,
      importedFile: full(handoff.importedFile), at: handoff.at,
      error: interrupted ? "Studio restarted before the app confirmed opening. Edit the working copy or start a new handoff." : handoff.error || "",
    };
  }

  list(project, canManage = true) {
    const state = readState(project);
    return {
      canManage,
      apps: known.map((app) => {
        const installed = Boolean(where(app, this.roots));
        const enabled = state.enabled.includes(app.id);
        return { id: app.id, name: app.name, installed, enabled, formats, status: !installed ? "Unavailable on this Mac" : enabled ? "File handoff enabled" : "Ready to enable" };
      }),
      handoffs: state.handoffs.slice().reverse().map((item) => this.#view(project, item)),
    };
  }

  connect(project, { app: id, enabled }) {
    const app = findApp(id);
    if (typeof enabled !== "boolean") throw fail(400, "Choose whether to enable this app for the project.");
    if (enabled && !where(app, this.roots)) throw fail(409, app.name + " was not found on this Mac. Install it, then check again.");
    const state = readState(project);
    state.enabled = state.enabled.filter((one) => one !== id);
    if (enabled) state.enabled.push(id);
    persist(project, state);
    return this.list(project);
  }

  async handoff(project, { app: id, file, requestId }) {
    const app = findApp(id);
    if (typeof requestId !== "string" || !/^[\w-]{1,96}$/.test(requestId)) throw fail(400, "Give the file handoff a request ID.");
    const state = readState(project);
    const real = this.studio.inside(project, file);
    if (!real) throw fail(404, "The selected file is missing or outside this project.");
    const root = fs.realpathSync(this.store.folderOf(project));
    const source = path.relative(root, real);
    const existing = state.handoffs.find((item) => item.requestId === requestId);
    if (existing) {
      if (existing.app !== id || existing.source !== source) throw fail(409, "That request was used for another file handoff.");
      return { handoff: this.#view(project, existing) };
    }
    if (!state.enabled.includes(id)) throw fail(409, "Enable " + app.name + " for this project first.");
    const appPath = where(app, this.roots);
    if (!appPath) throw fail(409, app.name + " is unavailable on this Mac.");
    const wallItem = this.studio.made(project).find((item) => item.kind === "picture" && item.file && this.studio.inside(project, item.file) === real);
    if (!wallItem) throw fail(400, "Choose a picture on this project's Studio wall.");
    const bytes = imageBytes(real, this.limit);
    const handoffId = randomUUID();
    const workingFile = path.join(copyDir(root, handoffId), cleanName(path.basename(real)));
    fs.writeFileSync(workingFile, bytes, { flag: "wx", flush: true });
    const item = { id: handoffId, requestId, app: id, source, sourceItem: wallItem.id, inputHash: digest(bytes), workingFile: path.relative(root, workingFile), state: "opening", at: new Date().toISOString() };
    state.handoffs.push(item);
    persist(project, state);
    this.opening.add(item.id);
    let error = "";
    try {
      if (!process.env.ABRACADABRA_NO_OPEN) await execute("/usr/bin/open", ["-a", appPath, workingFile], { timeout: 12000, env: childEnv() });
    } catch {
      error = app.name + " could not open the working copy. Open the copy manually or check the app and try again.";
    } finally {
      this.opening.delete(item.id);
    }
    // Other handoffs and connection changes may have landed while Launch Services was opening the app.
    const latest = readState(project);
    const receipt = latest.handoffs.find((one) => one.id === item.id);
    Object.assign(receipt, { state: error ? "failed" : "opened", error });
    persist(project, latest);
    return { handoff: this.#view(project, receipt) };
  }

  accept(project, { id }) {
    const state = readState(project);
    const item = state.handoffs.find((one) => one.id === id);
    if (!item) throw fail(404, "This project has no such file handoff.");
    if (item.state === "imported") return { handoff: this.#view(project, item) };
    if (!state.enabled.includes(item.app)) throw fail(409, "Enable this app again to import its edit.");
    if (this.opening.has(id)) throw fail(409, "The app is still opening this copy.");
    const root = fs.realpathSync(this.store.folderOf(project));
    const expected = path.join(root, item.workingFile);
    const real = this.studio.inside(project, expected);
    if (!real || real !== expected) throw fail(404, "The original working copy has moved. Save your edited picture back to that file.");
    const bytes = imageBytes(real, this.limit);
    if (digest(bytes) === item.inputHash) throw fail(409, "The working copy has no saved changes yet. Save or export over it in the app, then import again.");
    const app = findApp(item.app);
    const file = path.parse(real);
    const kept = this.studio.keep(project, cleanName(file.name + " - " + app.name + file.ext), bytes, {
      words: "Edited in " + app.name + " from " + path.basename(item.source), exportId: "handoff-" + item.id, maker: app.name,
    });
    item.state = "imported";
    item.importedFile = path.relative(root, this.studio.inside(project, kept.file));
    item.job = kept.job.id;
    persist(project, state);
    return { handoff: this.#view(project, item) };
  }
}
