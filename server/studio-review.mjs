// Studio → Socials is a local copy and a draft. The caller only gets to name gallery items,
// never arbitrary paths, accounts or a publishing operation.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { cleanName, describe } from "./files.mjs";
import { fileRevision } from "./studio.mjs";
import { NETWORKS, mediaKindOf, problemsOf } from "../web/socials-rules.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const changed = () => fail(409, "An asset changed. Refresh the Studio gallery and select it again.");
const conflict = () => fail(409, "That request was used for another Studio draft.");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reviewDir(root) {
  const folder = path.join(root, "socials");
  if (!fs.existsSync(folder)) fs.mkdirSync(folder, { mode: 0o700 });
  if (!fs.lstatSync(folder).isDirectory() || fs.realpathSync(folder) !== folder) {
    throw fail(400, "The Socials folder must be inside this project.");
  }
  return fs.mkdtempSync(path.join(folder, "studio-"));
}

function matches(item, bytes) {
  if (item.kind === "picture") {
    const picture = describe(bytes);
    return picture.kind === "picture" && picture.ext === path.extname(item.name).toLowerCase().replace(".jpeg", ".jpg");
  }
  return bytes.length >= 12 && ["ftyp", "moov", "mdat", "wide"].includes(bytes.toString("latin1", 4, 8));
}

// Hold the original file open, check its revision on both sides of the read and hash exactly
// the bytes written. Stream one file at a time so a video never needs to fit in memory.
async function snapshot(item, file, destination, limit) {
  const input = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  let output;
  try {
    const stat = await input.stat();
    if (!stat.isFile() || fileRevision(stat) !== item.revision || fs.realpathSync(file) !== file) throw changed();
    if (stat.size > limit) throw fail(413, "This asset exceeds the Studio file size limit.");
    if (!stat.size) throw fail(415, "That asset is empty.");
    output = await fs.promises.open(destination, "wx", 0o600);
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(stat.size, 512 * 1024));
    let at = 0;
    while (at < stat.size) {
      const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, stat.size - at), at);
      if (!bytesRead) throw changed();
      const chunk = buffer.subarray(0, bytesRead);
      if (!at && !matches(item, chunk)) throw fail(415, "That asset does not match its file type. Export it again in Studio.");
      hash.update(chunk);
      await output.writeFile(chunk);
      at += bytesRead;
    }
    if (fileRevision(await input.stat()) !== item.revision || fileRevision(fs.statSync(file)) !== item.revision) throw changed();
    await output.sync();
    return { id: item.id, name: item.name, revision: item.revision, size: stat.size, sha256: hash.digest("hex") };
  } finally {
    await Promise.all([input.close(), output?.close()]);
  }
}

export class StudioReviews {
  constructor({ store, studio, socials, limit, on = () => true }) {
    Object.assign(this, { store, studio, socials, limit, on });
    this.pending = new Map();
  }

  #pair(gallery, input, winner) {
    const { choice, candidates, reason } = input || {};
    if (!Array.isArray(candidates) || candidates.length!==2 || candidates[0]?.id===candidates[1]?.id ||
        typeof reason!=="string" || !reason.trim() || reason.length>600 || !(winner ? choice==="A"||choice==="B" : choice==="neither"))
      throw fail(400,"Choose two versions and add a short reason.");
    const pair=candidates.map(candidate=>{
      const item=gallery.get(candidate?.id);
      if (!item?.file || !item.kind || item.kind!==mediaKindOf(item.name) || item.revision!==candidate.revision) throw changed();
      return {id:item.id,name:item.name,revision:item.revision,kind:item.kind};
    });
    if (pair[0].kind!==pair[1].kind || (winner && pair[choice==="A"?0:1].id!==winner.id)) throw changed();
    return {choice,reason:reason.trim(),candidates:pair};
  }

  reject(project,{requestId,pair}) {
    if (!uuid.test(requestId) || !pair?.reason?.trim?.()) throw fail(400,"Explain why neither version works.");
    const gallery=new Map(this.studio.made(project,Infinity).map(item=>[item.id,item]));
    return this.socials.rejectPair(project,requestId,this.#pair(gallery,pair,null));
  }

  async create(project, body) {
    const { requestId, ids, revisions, network, text = "" } = body || {};
    if (typeof requestId !== "string" || !uuid.test(requestId)) throw fail(400, "Start a new Studio draft request.");
    if (typeof network !== "string" || !Object.hasOwn(NETWORKS, network)) throw fail(400, "Choose a social network.");
    if (typeof text !== "string") throw fail(400, "The caption must be text.");
    if (!Array.isArray(ids) || !ids.length || ids.length > 35 || ids.some(id => typeof id !== "string" || !id) || new Set(ids).size !== ids.length) {
      throw fail(400, "Select up to 35 different pictures or one video.");
    }
    if (!Array.isArray(revisions) || revisions.length !== ids.length || revisions.some(r => typeof r !== "string" || !r)) {
      throw fail(400, "Select the Studio assets again.");
    }
    const pair = body.pair;
    if (pair && ids.length!==1) throw fail(400,"Select one winning version.");
    const fingerprint = createHash("sha256").update(JSON.stringify([project.id, ids, revisions, network, text, ...(pair?[pair]:[])])).digest("hex");
    const existing = this.socials.studioDraft(requestId, fingerprint);
    if (existing) return { post: existing };
    const pending = this.pending.get(requestId);
    if (pending) {
      if (pending.fingerprint !== fingerprint) throw conflict();
      return pending.promise;
    }
    const promise = this.#create(project, { requestId, ids, revisions, network, text, fingerprint, pair });
    this.pending.set(requestId, { fingerprint, promise });
    try {
      return await promise;
    } finally {
      this.pending.delete(requestId);
    }
  }

  async #create(project, { requestId, ids, revisions, network, text, fingerprint, pair }) {
    const started = this.on();
    const check = () => {
      if (!started || this.on() !== started) throw fail(409, "Studio or Socials was switched off. No draft was saved.");
    };
    check();
    const gallery = new Map(this.studio.made(project, Infinity).map(item => [item.id, item]));
    const items = ids.map((id, index) => {
      const item = gallery.get(id);
      if (!item) throw fail(404, "An asset is missing from this project's Studio gallery.");
      if (!item.file || !item.kind || item.kind !== mediaKindOf(item.name)) throw fail(415, "Choose a supported picture or video.");
      if (revisions[index] !== item.revision) throw changed();
      return item;
    });
    const decision=pair ? this.#pair(gallery,pair,items[0]) : null;
    const options = { tiktok: { ai: true, ...(network === "tiktok" && items[0].kind === "picture" ? { inbox: true, routed: true } : {}) } };
    // Use the same local format/count/caption checks as the editor, without looking up an account.
    const problem = problemsOf({ text, media: items, to: ["review"], options }, [{ id: "review", network }])[0];
    if (problem) throw fail(400, problem.words);

    const root = fs.realpathSync(this.store.folderOf(project));
    const dir = reviewDir(root);
    const media = [];
    const assets = [];
    try {
      for (const [index, item] of items.entries()) {
        const source = this.studio.inside(project, item.file);
        if (!source || !source.startsWith(root + path.sep) || fs.realpathSync(dir) !== dir) throw changed();
        const name = cleanName(item.name);
        const file = path.join(dir, (index + 1) + "-" + (Buffer.byteLength(name) > 245 ? "asset" + path.extname(item.name) : name));
        assets.push(await snapshot(item, source, file, this.limit));
        check();
        media.push({ project: project.id, file });
      }
      if (this.store.projects.get(project.id) !== project || fs.realpathSync(dir) !== dir) throw changed();
      const post = await this.socials.save(
        { project: project.id, for: network, to: [], text, media, options }, "", "you",
        { requestId, ids, assets, fingerprint, ...(decision ? {pair:decision} : {}) },
      );
      return { post };
    } catch (error) {
      // Never remove a committed draft's files if the event notification failed.
      if (!this.socials.studioDraft(requestId, fingerprint) && fs.existsSync(dir) && fs.realpathSync(dir) === dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      if (error.status) throw error;
      if (["ENOENT", "ELOOP", "ENOTDIR"].includes(error.code)) throw changed();
      throw fail(500, "Could not save the draft. Check free space and access to this project's folder.");
    }
  }
}
