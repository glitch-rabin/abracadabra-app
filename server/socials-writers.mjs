// Drafts written by agents, for the Socials tab: a post about something a feed of the deck shows.
//
// - You ask one of your agents. It is asked in a chat of its own, "Drafts" in the project "Socials", with a
//   message of yours: the chat shows what was asked and what came back, and the project's brief is where you say
//   how you write. In that project agents ask before they change a file or run a command, because what they
//   read there was written by strangers on a network.
// - The post in the agent's answer becomes a draft in the Socials tab, marked with who wrote it and what it is
//   about. Nothing is posted: a draft stays a draft, whoever wrote it.
// - One agent writes one draft at a time, each in a turn of its own, so every answer belongs to one request.
//   Another agent writes meanwhile.
// - What a network's words say starts no agent, and neither does the draft that comes back (server/index.mjs).
// - Nothing is asked by itself: after the app starts again, what was not written yet says so and waits for you.
//
// What waits or failed is kept in socials-writers.json in the data folder, with where the chat is.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NETWORKS, planOf } from "../web/socials-rules.js";
import { commentAgain, commentRequest, draftRequest } from "./prompts.mjs";
import { RECEIPTS_STARTER, VOICE_STARTER, tellsIn, tidy } from "./voice.mjs";
import { aboutView } from "./socials.mjs";
import { writeWhole } from "./write.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });
const NOT_THERE = "That is not in the column any more. Refresh it, then ask again.";
const STOPPED = "The app stopped before it was written. Ask again.";
const CAN_WRITE = ["ready", "working", "checking"];
const MOST = 20; // requests that may be there at one time
const COMMENTS = 60; // comments kept, the newest
const RECEIPTS = 40; // receipts kept, each at most RECEIPT letters
const RECEIPT = 300;
/** The kinds of comment an agent is asked for (server/prompts.mjs), in the order they are offered. */
// The moves a comment is asked for (server/prompts.mjs), in the order they are offered. The last two are the
// kinds of before 8 Dec 2026: comments written then keep their names.
const KINDS = ["add", "pushback", "question", "story", "receipt", "step"];
const VOICE_MOST = 6000; // letters of your voice kept
const TAKE_MOST = 600; // letters of your own take on a post

/**
 * The comments in an agent's answer to a request for a comment: its moves as JSON in a code block (the ones it
 * left empty are left out), or, without them, the answer's one comment ({ kind: "comment" }).
 */
export function commentsIn(answer) {
  const inside = postIn(answer);
  let given = null;
  for (const tried of [inside, /\{[\s\S]*\}/.exec(inside)?.[0]]) {
    if (given || !tried) continue;
    try {
      given = JSON.parse(tried);
    } catch {
      // not the three kinds
    }
  }
  const said = given && typeof given === "object" && !Array.isArray(given) ? given : null;
  const short = (text) => [...String(text).trim()].slice(0, 1500).join("");
  // An answer in the kinds of before keeps their order: the receipt first.
  const order = said && (typeof said.receipt === "string" || typeof said.step === "string") ? ["receipt", "step", "question"] : KINDS;
  if (said && order.some((kind) => typeof said[kind] === "string")) return order.filter((kind) => typeof said[kind] === "string" && said[kind].trim()).map((kind) => ({ kind, text: short(said[kind]) }));
  return inside ? [{ kind: "comment", text: short(inside) }] : [];
}

/** The post in an agent's answer: what stands in its first code block, or the whole answer when there is none. */
export function postIn(answer) {
  const text = String(answer ?? "").replace(/\r\n?/g, "\n");
  // A block: three backticks, maybe a word, a new line, the post. One that was never closed runs to the end.
  for (const [, inside] of text.matchAll(/```[^\n`]*\n([\s\S]*?)(?:```|$)/g)) if (inside.trim()) return inside.trim();
  const short = /```([^`\n]+)```/.exec(text); // a block on one line
  if (short?.[1].trim()) return short[1].trim();
  if (text.includes("```")) return ""; // only empty blocks
  const plain = text.trim();
  const wrapped = /^"([^"]*)"$/.exec(plain) || /^“([^“”]*)”$/.exec(plain);
  return (wrapped ? wrapped[1] : plain).trim();
}

/**
 * The plan in an agent's answer to a request for TikTok (server/prompts.mjs asks for one, as JSON in a code block):
 * { plan, text }, the plan kept clean and its caption as the draft's words. An answer without a plan is a caption,
 * as for any other network: { plan: null, text }.
 */
export function planIn(answer) {
  const inside = postIn(answer);
  let given = null;
  // The block is the plan, or holds it between a few words.
  for (const tried of [inside, /\{[\s\S]*\}/.exec(inside)?.[0]]) {
    if (given || !tried) continue;
    try {
      given = JSON.parse(tried);
    } catch {
      // not a plan
    }
  }
  const said = given && typeof given === "object" && !Array.isArray(given) ? given : null;
  const caption = typeof said?.caption === "string" ? [...said.caption].slice(0, 5000).join("").trim() : null;
  const plan = planOf(said);
  return { plan, text: plan ? caption || "" : (caption ?? inside) };
}

/** What a feed showed, as it is kept with a request and with the draft: enough to ask again, and to name it. */
const snapshot = (item) => ({
  network: item.network,
  kind: item.kind,
  url: String(item.url || ""),
  text: [...String(item.text || "")].slice(0, 2000).join(""),
  author: { name: item.author?.name || "", handle: item.author?.handle || "" },
  stats: item.stats || {},
  sound: item.sound || "",
});

export class Writers {
  /**
   * `store`: the projects and chats. `socials`: where a draft is kept. `feeds`: what the deck's columns show.
   * `agent(id)`: { id, name, status } of an agent, or nothing. `say(room, agent, text, id)`: write `text` into the
   * chat as a message of yours for that one agent, marked as the request `id`, and start its turn; gives the
   * message's id. `halt(room, agent, message)`: stop the turn that answers that message ("stopping"), or take
   * the message out of the line ("dropped"); "" when neither is there. `emit(type, data)`: tells the open pages.
   * `shown(what, thing)`: a new "project" or "room" is there.
   */
  constructor({ home, store, socials, feeds, agent, say, halt, emit = () => {}, shown = () => {} }) {
    Object.assign(this, { store, socials, feeds, agent, say, halt, emit, shown });
    this.file = path.join(home, "socials-writers.json");
    this.place = { project: "", room: "" };
    this.requests = new Map(); // by id, oldest first
    // Comments your agents wrote on posts by others (the LinkedIn desk), by the post's address: you post them yourself.
    this.comments = new Map();
    // Your receipts: true things from your work, one a line. The only facts about you a comment may use. Until you
    // keep your own (`receiptsSet`), the starter stands in (server/voice.mjs).
    this.receipts = [];
    this.receiptsSet = false;
    // Your voice: how you write and what you think, as every request for a comment carries it. "": the starter.
    this.voice = "";
    this.#load();
  }

  #load() {
    let kept = null;
    try {
      kept = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return; // nothing kept yet
    }
    this.place = { project: String(kept.project || ""), room: String(kept.room || "") };
    for (const request of kept.requests || []) {
      // The app stopped while it waited or was being written: the answer will not come. Nothing is asked again
      // by itself, because asking spends your usage.
      if (request.state !== "failed") Object.assign(request, { state: "failed", error: STOPPED });
      this.requests.set(request.id, request);
    }
    for (const comment of kept.comments || []) if (comment?.key) this.comments.set(comment.key, comment);
    this.receipts = Array.isArray(kept.receipts) ? kept.receipts.filter((one) => typeof one === "string") : [];
    this.receiptsSet = kept.receiptsSet === true || this.receipts.length > 0;
    this.voice = typeof kept.voice === "string" ? kept.voice : "";
  }

  #save() {
    writeWhole(this.file, JSON.stringify({ ...this.place, requests: [...this.requests.values()], comments: [...this.comments.values()].slice(-COMMENTS), receipts: this.receipts, receiptsSet: this.receiptsSet, voice: this.voice }));
  }

  /**
   * A request as the page gets it. `state`: "waiting" (its agent writes another one first), "writing" or "failed".
   * `room`: the chat it is asked in, once it was handed to its agent ("" before).
   */
  view(request) {
    return { id: request.id, agent: request.agent, for: request.for, ...(request.project ? {project:request.project} : {}), ...(request.as === "comment" ? { as: "comment" } : {}), about: aboutView(request.about), state: request.state, error: request.error, again: request.again, room: request.room, createdAt: request.createdAt };
  }

  /** A comment as the page gets it: { key (the post's address), text, by, for, about, at, made: { room, message } }. */
  commentView = (comment) => ({ key: comment.key, text: comment.text, options: comment.options || [{ kind: "comment", text: comment.text }], by: comment.by, for: comment.for, about: aboutView(comment.about), at: comment.at, made: comment.made });

  /** Your receipts: your own, or the starter while you kept none (`starter`). */
  receiptsView() {
    return { receipts: this.receiptsSet ? [...this.receipts] : [...RECEIPTS_STARTER], starter: !this.receiptsSet };
  }

  /** Your voice: your own words, or the starter while you kept none (`starter`). */
  voiceView() {
    return { voice: this.voice || VOICE_STARTER, starter: !this.voice };
  }

  /** Keep your voice: words, with their lines as you wrote them. Emptied, the starter is back. */
  setVoice(given) {
    if (typeof given !== "string") throw failure(400, "Say how you write, in words.");
    const words = given
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+$/, ""))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    this.voice = [...words].slice(0, VOICE_MOST).join("");
    this.#save();
    return this.voiceView();
  }

  /**
   * Keep your receipts: `given` is a list, or words with one receipt a line. Each is trimmed and cut to RECEIPT
   * letters; empty lines and the same one twice are left out; RECEIPTS at the most.
   */
  setReceipts(given) {
    const lines = Array.isArray(given) ? given : typeof given === "string" ? given.split(/\r?\n/) : null;
    if (!lines || lines.some((one) => typeof one !== "string")) throw failure(400, "Say your receipts: one true thing a line.");
    const kept = [];
    for (const line of lines) {
      const one = [...line.replace(/\s+/g, " ").trim()].slice(0, RECEIPT).join("");
      if (one && !kept.includes(one)) kept.push(one);
    }
    this.receipts = kept.slice(0, RECEIPTS);
    this.receiptsSet = true;
    this.#save();
    return this.receiptsView();
  }

  /** Where drafts are asked ("" until the first one), what waits, is being written or failed, and the comments written, when there are any. */
  about() {
    const comments = [...this.comments.values()].map(this.commentView);
    return { ...this.place, requests: [...this.requests.values()].map((request) => this.view(request)), ...(comments.length ? { comments } : {}) };
  }

  #changed(request) {
    this.#save();
    this.emit("socials-writer", this.view(request));
  }

  /** A request is over: its draft is there (`post`), or it was stopped. */
  #gone(request, post = "") {
    this.requests.delete(request.id);
    this.#save();
    this.emit("socials-writer", { id: request.id, gone: true, ...(post ? { post } : {}) });
  }

  #fail(request, why) {
    Object.assign(request, { state: "failed", error: why });
    this.#changed(request);
  }

  #request(id) {
    const request = this.requests.get(id);
    if (!request) throw failure(404, "That request is not here any more.");
    return request;
  }

  /** The chat where drafts are asked. It is made when the first one is asked, and again when it is gone. */
  #room() {
    let project = this.store.projects.get(this.place.project);
    if (!project) {
      const taken = [...this.store.projects.values()].some((one) => one.name.toLowerCase() === "socials");
      project = this.store.createProject(taken ? "Socials drafts" : "Socials");
      // What is read here comes from the networks: an agent asks before it changes a file or runs a command.
      this.store.updateProject(project.id, { hands: "ask" });
      this.shown("project", project);
    }
    let room = this.store.rooms.get(this.place.room);
    if (!room || room.archived || room.project !== project.id) {
      room = this.store.createRoom({ project: project.id, name: "Drafts" });
      this.shown("room", room);
    }
    this.place = { project: project.id, room: room.id };
    return room;
  }

  /** Hand the next request of an agent to it, unless it is writing one already. */
  #next(agentId) {
    const mine = [...this.requests.values()].filter((request) => request.agent === agentId);
    if (mine.some((request) => request.state === "writing")) return;
    const request = mine.find((one) => one.state === "waiting");
    if (!request) return;
    try {
      const room = this.#room();
      Object.assign(request, { state: "writing", room: room.id });
      const network = NETWORKS[request.for];
      const words = request.as === "comment" ? commentRequest({ network, about: request.about, receipts: this.receiptsView().receipts, voice: this.voiceView().voice, take: request.take }) : draftRequest({ network, about: request.about, again: request.again, taste: this.socials.taste(request.for,request.project || room.project) });
      request.message = this.say(room, agentId, words, request.id);
      this.#changed(request);
    } catch (err) {
      this.#fail(request, String(err?.message || err));
    }
  }

  /**
   * Ask an agent for a draft. `given`: { agent, for, column, item } for something a column shows, or { post }
   * for another take on a draft an agent wrote (the same agent and network, unless `agent` or `for` name others).
   * With `as: "comment"` it is a comment on what a column shows, kept by its address, for you to post under it.
   */
  async ask(given = {}) {
    const comment = given.as === "comment";
    if (comment && given.post !== undefined) throw failure(400, "A comment is on a post someone wrote: say which one.");
    let about = null;
    // Destination only. Untrusted feed content still runs in the permission-limited Socials room.
    let project = comment ? "" : String(given.project || "");
    let network = String(given.for || "");
    let agentId = String(given.agent || "");
    if (given.post !== undefined) {
      const before = this.socials.writtenAbout(String(given.post));
      if (!before) throw failure(400, "That draft is not about something from a feed.");
      about = before.about;
      project = before.project || "";
      network ||= before.network;
      agentId ||= before.by;
    }
    if (project && !this.store.projects.has(project)) throw failure(400, "Choose a project for the draft.");
    if (!Object.hasOwn(NETWORKS, network)) throw failure(400, "Say which network the post is for: X, LinkedIn, TikTok or Instagram.");
    const agent = this.agent(agentId);
    if (!agent) throw failure(400, "Pick who writes it.");
    if (!CAN_WRITE.includes(agent.status)) throw failure(400, `${agent.name} is not ready to write. Look under Agents.`);
    const again = Boolean(about);
    if (!about) {
      const item = this.feeds.item(String(given.column || ""), String(given.item || ""));
      if (!item) throw failure(404, NOT_THERE);
      about = snapshot(item);
    }
    if (this.requests.size >= MOST) throw failure(400, "That is a lot at once. Wait until some of them are written.");
    if (comment && !about.url) throw failure(400, "That has no address to comment under.");
    // Your own take on the post, in a few words: the comment is written from it.
    const take = comment && typeof given.take === "string" ? [...given.take.replace(/\s+/g, " ").trim()].slice(0, TAKE_MOST).join("") : "";
    const request = { id: randomUUID().slice(0, 8), agent: agent.id, for: network, ...(comment ? { as: "comment" } : {}), ...(take ? { take } : {}), about, again, state: "waiting", error: "", room: "", message: "", createdAt: new Date().toISOString() };
    if (project) request.project = project;
    this.requests.set(request.id, request);
    this.#changed(request);
    this.#next(agent.id);
    return { request: this.view(request), ...this.place };
  }

  /**
   * The turn that answered a request is over (server/index.mjs). `reply`: the answer, when there is one.
   * `stopped`: the turn was stopped. `why`: what is said in the chat when no answer came.
   */
  async over({ id, reply = null, stopped = false, why = "" }) {
    const request = this.requests.get(id);
    if (!request || request.state !== "writing") return;
    const name = this.agent(request.agent)?.name || request.agent;
    try {
      // You stopped it: no draft, also when it had written half of one. Stopped for another reason: that is said.
      if (stopped) why ? this.#fail(request, why) : this.#gone(request);
      else if (!reply) this.#fail(request, why || `${name} did not answer. Ask again.`);
      else if (request.as === "comment") {
        // A comment: kept by the post's address (another take replaces it), with the kinds to pick from. No draft
        // comes of it.
        // What came back is tidied, then read for the giveaways of generated text (server/voice.mjs). A choice
        // with one is left out while a clean one is there. With none clean the agent is asked once more, by name
        // of what gave each away; what comes then is kept, with its giveaways named.
        const read = commentsIn(reply.text)
          .map((one) => ({ kind: one.kind, text: tidy(one.text) }))
          .filter((one) => one.text)
          .map((one) => ({ ...one, tells: tellsIn(one.text) }));
        const clean = read.filter((one) => !one.tells.length).map(({ kind, text }) => ({ kind, text }));
        if (read.length && !clean.length && !request.redone) {
          request.redone = true;
          request.message = this.say(this.#room(), request.agent, commentAgain(read), request.id);
          this.#changed(request);
          return;
        }
        const options = clean.length ? clean : read;
        if (!options.length) this.#fail(request, `${name} wrote nothing that could be a comment. Open the chat, or ask again.`);
        else {
          const kept = { key: request.about.url, text: options[0].text, options, by: request.agent, for: request.for, about: request.about, at: new Date().toISOString(), made: { room: reply.room, message: reply.id } };
          this.comments.delete(kept.key);
          this.comments.set(kept.key, kept);
          this.emit("socials-comment", this.commentView(kept));
          this.#gone(request);
        }
      } else {
        // For TikTok the agent was asked for a plan: the kind of TikTok, the hook, a script or slides, with a caption.
        const { plan, text } = request.for === "tiktok" ? planIn(reply.text) : { plan: null, text: postIn(reply.text) };
        if (!text && !plan) this.#fail(request, `${name} wrote nothing that could be a post. Open the chat, or ask again.`);
        else {
          const post = await this.socials.written({ text, plan, project: request.project, by: request.agent, network: request.for, about: request.about, made: { room: reply.room, message: reply.id } });
          this.#gone(request, post.id);
        }
      }
    } catch (err) {
      this.#fail(request, String(err?.message || err));
    }
    this.#next(request.agent);
  }

  /** A request that waited in the chat's own line will get no turn of its own (server/index.mjs says why). */
  dropped(id, why) {
    const request = this.requests.get(id);
    if (!request || request.state !== "writing") return;
    this.#fail(request, why);
    this.#next(request.agent);
  }

  /** Stop a request: one that waits is taken off, one that is being written stops its agent. No draft comes of it. */
  stop(id) {
    const request = this.#request(id);
    // Its turn is stopped: when that is over, over() takes the request off. Without a turn it is taken off here.
    if (request.state === "writing" && this.halt(request.room, request.agent, request.message) === "stopping") return { ok: true };
    this.#gone(request);
    this.#next(request.agent);
    return { ok: true };
  }

  /** Socials was switched off: nothing is written for it any more. What was asked for says why. */
  switchedOff() {
    for (const request of [...this.requests.values()]) {
      if (request.state === "failed") continue;
      const writing = request.state === "writing";
      // Said as failed first: when its agent's turn is over, no draft comes of it.
      this.#fail(request, "Socials was switched off before this was written. Ask again.");
      if (writing) this.halt(request.room, request.agent, request.message);
    }
  }

  /** Ask once more for one that failed. */
  again(id) {
    const request = this.#request(id);
    if (request.state !== "failed") throw failure(409, "It is being written already.");
    const agent = this.agent(request.agent);
    if (!agent || !CAN_WRITE.includes(agent.status)) throw failure(400, `${agent?.name || "That agent"} is not ready to write. Look under Agents.`);
    Object.assign(request, { state: "waiting", error: "" });
    this.#changed(request);
    this.#next(request.agent);
    return { request: this.view(request), ...this.place };
  }

  /** Take one that failed off the list. */
  remove(id) {
    const request = this.#request(id);
    if (request.state !== "failed") throw failure(409, "It is being written. Stop it first.");
    this.#gone(request);
    return { ok: true };
  }
}
