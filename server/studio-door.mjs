// The Studio, for agents: the server's side of what an agent's door may ask (the door itself is
// server/memory-door.mjs, the program an agent talks to).
// An agent can look at the Studio's models and have something made in its chat's project.
// - It may use every source that is ready and switch between them freely: nobody has to switch anything first. The list of models shares its room between the sources, so each one
//   shows, and names every source; an order that names a model and no source goes to the source that has it.
// - Within its source's allowance a day it is made at once, without a card. The
//   allowance is what agents may spend there without asking, in the source's own credits ("studio" >
//   "withoutAskingPerDay" in the config). The chat gets a line with who makes what, at what price.
// - Otherwise asking puts a card into the chat, with the model and the price, and nothing is sent or spent until
//   you say yes on the app's own page: for a source without an allowance, when the price is not known before it
//   is made, and when today's allowance is used up (then a line says why). The card has no "always allow".
// - What was made without asking today is counted from the Studio's own jobs: a restart does not reset it.
// - The card is a question like the ones agents ask before they use a tool (it counts as "needs you"), but it
//   belongs to no answer in progress: it stays when the agent's answer is over.
// - The agent is not kept waiting for you. Asking, and looking again, wait a moment at most and then say how
//   things stand.
// - After your yes it is a job like any other. The chat gets a line when it is made, or when it could not be.
// - Requests live in this server's memory: after a restart an open one is gone, and the agent is told to ask again.
// - Your yes is for the one job on the card. Setting a project to "Don't ask" is no yes to spend: a card that waits
//   goes on waiting.
// - When the Studio is switched off, every card that waits is taken back, and nothing is ordered any more, not even
//   on a yes that comes a moment later.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { priceOf, priceWords } from "../web/studio-price.js";

const failure = (status, message) => Object.assign(new Error(message), { status });
const A = { picture: "a picture", video: "a video", sound: "a sound" };
const WHICH = "The Studio makes a picture, a video or a sound. Say which.";
const UNKNOWN = "That request is not known here. If the app was restarted since, ask again.";
const STOPPED = "It was stopped before it was made.";
const SWITCHED_OFF = "The Studio was switched off, so nothing was ordered.";
const MOST_OPEN = 3; // cards that wait for you in one chat
const MOST_LISTED = 40; // models in one answer

/**
 * Room for `most` items, shared between lists in turns, so that each list gets its part and a short one leaves the
 * rest of its part to the others. Each list keeps its own order, and the lists stay one after the other.
 */
function shareOut(lists, most) {
  const take = lists.map(() => 0);
  let left = most;
  while (left > 0) {
    let moved = false;
    for (let at = 0; at < lists.length && left > 0; at++) {
      if (take[at] >= lists[at].length) continue;
      take[at]++;
      left--;
      moved = true;
    }
    if (!moved) break;
  }
  return lists.flatMap((list, at) => list.slice(0, take[at]));
}

/** A price as the card says it: "About 6 credits", and the same in dollars where the source lists what a credit is worth. */
const priceSaid = (price, usd) => {
  const said = priceWords(price, usd);
  return { text: said.text || "Price not known", money: said.money || "" };
};
/** No price here, but a page of the service that has them: the card names it. It is no price, so the card is always asked. */
const away = (view) => (view?.pricesAt ? { per: "away", at: view.pricesAt } : null);
const withMoney = ({ text, money }) => (money ? `${text} (${money})` : text);

export class StudioDoor {
  /**
   * `asks`: the questions that wait for you (id -> { view, answer }), shared with the server. `emit(type, data)`
   * tells the page. `note(room, text, extra)` writes a line into a chat. `nameOf(agentId)`. `you`: your name.
   * `waitMs`: how long asking, or looking again, waits for you and for the job before it answers anyway.
   * `withoutAsking`: { sourceId: credits } that agents may spend a day at each source without a card.
   * `on()`: is the Studio switched on right now?
   */
  constructor({ studio, store, asks, emit, note, nameOf, you, waitMs = 45_000, withoutAsking = {}, on = () => true }) {
    Object.assign(this, { studio, store, asks, emit, note, nameOf, you, waitMs, withoutAsking: withoutAsking || {}, on });
    this.requests = new Map(); // id -> a request: asked, then refused, or making and then done or failed
  }

  /** The sources that are ready, in the order the page lists them. */
  async #ready() {
    const ready = [];
    for (const source of this.studio.listed()) if (await source.ready().catch(() => false)) ready.push(source);
    return ready;
  }

  /**
   * The models for one kind of thing, of every source that is ready, or of one (`source`, its id). A few words find
   * them by their name or by their source's name. One answer has room for MOST_LISTED models, shared between the
   * sources so that each one shows: Kie alone has more than that for a picture or a video, and Higgsfield's never
   * showed before. `sources` names each source that has a match, with how many models it has.
   */
  async models({ kind, find, source: only = "" }) {
    if (!A[kind]) throw failure(400, WHICH);
    const words = String(find || "").toLowerCase().split(/\s+/).filter(Boolean);
    const ready = await this.#ready();
    const wanted = String(only || "");
    if (wanted && !ready.some((source) => source.id === wanted)) throw failure(404, `No service "${wanted}" is ready in the Studio. Leave "source" out to see every service's models.`);
    const lists = [];
    for (const source of ready) {
      if (wanted && source.id !== wanted) continue;
      const list = [];
      for (const model of source.models()) {
        if (model.kind !== kind) continue;
        const text = `${model.name} ${model.id} ${model.family || ""} ${source.name} ${source.id}`.toLowerCase();
        if (!words.every((word) => text.includes(word))) continue;
        // A model whose last tries failed on its service's side says so: agents pick another (see make).
        const failing = this.studio.failing(source.id, model.id);
        list.push({ source: source.id, sourceName: source.name, id: model.id, name: model.name, kind: model.kind, from: model.from || "", ...(failing ? { failing: failing.words } : {}) });
      }
      if (list.length) lists.push({ source, list });
    }
    const shown = shareOut(lists.map((one) => one.list), MOST_LISTED);
    const all = lists.reduce((sum, one) => sum + one.list.length, 0);
    return { models: shown, more: all - shown.length, sources: lists.map(({ source, list }) => ({ id: source.id, name: source.name, models: list.length })) };
  }

  /** What one model takes, and what it costs as it starts. */
  async model({ source: sourceId, id }) {
    const source = this.studio.sources.get(String(sourceId || ""));
    const view = source ? await source.modelView(String(id || "")) : null;
    if (!view) throw failure(404, "That model is not on the list.");
    const way = view.modes.words ? "words" : "picture";
    const mode = view.modes[way];
    const listed = priceOf(view.prices?.[way], { settings: mode.settings, picked: {}, seconds: mode.second, given: [], chars: 0 });
    const price = listed || (await this.#quoted(source, { model: view.id, kind: view.kind, prompt: mode.words ? "a test" : "", shape: mode.shape, seconds: mode.second, settings: {} })) || away(view);
    return { ...view, source: source.id, sourceName: source.name, price: withMoney(priceSaid(price, view.prices?.usd || 0)) };
  }

  /** A price from a source that has no list of prices, but names one when asked (Higgsfield's program estimates). */
  async #quoted(source, job) {
    const credits = await source.cost?.(job).catch(() => null);
    return typeof credits === "number" ? { per: "", low: credits, high: credits } : null;
  }

  /**
   * An agent asks for something to be made. It is checked as an order of yours would be. Within what is left of
   * its source's allowance today it is made at once. Otherwise it waits for your answer as a card in the chat, and
   * nothing is sent here.
   */
  async make(member, room, fields = {}, worker = "") {
    const asked = this.studio.pauses;
    const kind = String(fields.kind || "");
    if (!A[kind]) throw failure(400, WHICH);
    const project = this.store.projects.get(room.project);
    if (!project) throw failure(400, "This chat has no project to make it in.");
    if ([...this.requests.values()].filter((one) => one.room === room.id && one.state === "asked").length >= MOST_OPEN) throw failure(429, `Three requests already wait for ${this.you}'s answer in this chat. Wait for those first.`);
    // Where and with what: as the agent says. A model named without its source is made at the source that has it.
    // With neither: the first source that is ready for this, and its first model.
    let sourceId = String(fields.source || "");
    let modelId = String(fields.model || "");
    if (!sourceId || !modelId) {
      const ready = await this.#ready();
      const has = (one) => one.models().some((model) => model.kind === kind && (!modelId || model.id === modelId));
      const source = sourceId ? ready.find((one) => one.id === sourceId) : ready.find(has);
      if (!source && modelId) throw failure(400, `No service in the Studio has the model "${modelId}" for ${A[kind]}. Look for its id with studio_models.`);
      sourceId ||= source?.id || "";
      modelId ||= source?.models().find((model) => model.kind === kind)?.id || "";
    }
    // A model that keeps failing on its service's side is not ordered while something else can make it: the agent is
    // told what (5 Dec 2026: Kie's Topaz upscaler failed 6 of 6 tries, each after about three minutes).
    const failing = this.studio.failing(sourceId, modelId);
    const instead = failing ? this.studio.insteadFor({ source: sourceId, model: modelId, kind }) : null;
    if (instead) {
      const name = this.studio.sources.get(sourceId)?.models().find((model) => model.id === modelId)?.name || modelId;
      throw failure(400, `${name} is failing on ${failing.service}'s side lately: its last ${failing.streak} tries failed there. Make it with ${instead.modelName} on ${instead.sourceName} instead: source ${instead.source}, model ${instead.model}.`);
    }
    const files = Array.isArray(fields.files) ? fields.files.slice(0, 60).map((file) => ({ file: String(file) })) : [];
    const planned = await this.studio.plan(project, { source: sourceId || "none", kind, model: modelId, prompt: fields.prompt, shape: fields.shape, seconds: fields.seconds, settings: fields.settings, given: files.length ? files : undefined, by: member.id });

    const { job } = planned;
    const source = this.studio.sources.get(job.source);
    const price = planned.price || (await this.#quoted(source, job)) || away(await source.modelView(job.model));
    const said = priceSaid(price, planned.usd);
    if (!this.on() || asked !== this.studio.pauses) throw failure(409, SWITCHED_OFF); // switched off while this was checked, on again or not
    if (room.project !== project.id || this.store.rooms.get(room.id)?.project !== project.id) throw failure(409, "This chat changed projects while checking the order.");
    const id = randomUUID().replace(/-/g, "").slice(0, 12);
    job.asked = { id, room: room.id, agent: member.id, project: project.id, worker: worker || "" };
    const request = { ...job.asked, state: "asked", job, jobId: "", files: [], error: "", said: withMoney(said), waiters: new Set() };
    this.requests.set(id, request);
    const who = this.nameOf(member.id);

    // Without a card: at a price that is known before it is made, within what is left of its source's allowance.
    const allowance = Math.max(0, Number(this.withoutAsking[job.source]) || 0);
    if (allowance > 0) {
      const cost = price?.per === "" ? Number(price.high ?? price.low) : NaN;
      const money = priceWords({ per: "", low: allowance, high: allowance }, planned.usd).money;
      const allowed = `${allowance.toLocaleString("en-US")} ${planned.sourceName} credit${allowance === 1 ? "" : "s"}${money ? ` (${money})` : ""}`;
      if (this.studio.accountingLost) this.note(room, `${who} asks first because the Studio could not read today's spending.`);
      else if (!(Number.isFinite(cost) && cost >= 0)) this.note(room, `${who} asks first: its price is not known before it is made.`);
      else if (!(this.studio.spentWithoutAsking(job.source) + cost <= allowance)) this.note(room, `${who} asks first: today's allowance of ${allowed} is used up.`);
      else {
        job.free = true; // made without asking: it counts against its source's allowance of the day
        job.estimate ||= { low: price.low, high: price.high }; // what Higgsfield's program estimated, kept to be counted
        request.free = true;
        request.jobId = this.studio.start(job).id;
        request.state = "making";
        this.note(room, `${who} makes ${A[job.kind]} with ${job.modelName}. ${request.said}`);
        return this.#said(request, true);
      }
    }

    const view = {
      id,
      room: room.id,
      agent: member.id,
      turn: "", // it belongs to no answer in progress: it stays when the agent's answer is over
      title: `make ${A[job.kind]} with ${job.modelName}`,
      detail: [withMoney(said), job.prompt].filter(Boolean).join("\n"),
      options: [
        { id: "make", name: "Make it", kind: "allow_once" },
        { id: "no", name: "Not now", kind: "reject_once" },
      ],
      studio: { kind: job.kind, source: job.source, sourceName: planned.sourceName, model: job.model, modelName: job.modelName, price: said.text, money: said.money, words: job.prompt, shape: job.shape, seconds: job.seconds, settings: planned.settingsWords, files: job.given.map((one) => path.basename(one.file)) },
    };
    this.asks.set(id, { view, studio: true, answer: (optionId) => this.#answered(request, optionId) });
    this.emit("ask", view);
    return this.#said(request, true);
  }

  /** You answered the card. Yes: it is ordered now. Anything else: it is not. */
  #answered(request, optionId) {
    if (!this.asks.delete(request.id)) return;
    this.emit("ask-done", { id: request.id });
    const room = this.store.rooms.get(request.room);
    const who = this.nameOf(request.agent);
    const { job } = request;
    if (!room || room.project !== request.project) {
      request.state = "refused";
    } else if (!this.on()) {
      request.state = "off";
      if (room) this.note(room, `${who}'s ${job.kind} with ${job.modelName} was not ordered: the Studio was switched off.`);
    } else if (optionId === "make") {
      request.jobId = this.studio.start(job).id;
      request.state = "making";
      if (room) this.note(room, `You said yes: ${who} makes ${A[job.kind]} with ${job.modelName}. ${request.said}`);
    } else {
      request.state = "refused";
      if (room) this.note(room, `You said no to ${who}'s ${job.kind} with ${job.modelName}.`);
    }
    this.#wake(request);
  }

  /** The Studio was switched off: every card that waits is taken back. (`on()` says so already.) */
  switchedOff() {
    for (const request of this.requests.values()) if (request.state === "asked") this.#answered(request, null);
  }

  /**
   * A request from before the app was started again. Its job was kept, and so was whose it is. Without this its agent
   * was told to ask again for something that is being made and paid for. `now`: how it stands, when that is known.
   */
  #fromBefore(job, now = "") {
    const { id, room, agent, project = job?.project, worker = "" } = job?.asked || {};
    if (!id || this.requests.has(id)) return null;
    const state = now || { waiting: "making", making: "making", done: "done", gone: "gone" }[job.state] || "failed";
    const request = { id, room, agent, project, worker, state, job, jobId: state === "gone" ? "" : job.id, files: [...(job.files || [])], error: job.state === "stopped" ? STOPPED : job.error || "", said: "", free: Boolean(job.free), waiters: new Set() };
    this.requests.set(id, request);
    return request;
  }

  /** A job changed (the Studio says so for every job): the request it belongs to, if any, follows it. */
  jobChanged(view) {
    this.#fromBefore(this.studio.jobs.get(view.id), "making"); // a job only changes while it is being made, or looked for again
    const request = [...this.requests.values()].find((one) => one.jobId === view.id && ["making", "failed"].includes(one.state));
    if (request?.state === "failed" && view.state === "making") request.state = "making"; // you had it looked for again
    if (request?.state !== "making" || !["done", "failed", "stopped"].includes(view.state)) return;
    const current = this.store.rooms.get(request.room);
    const room = current?.project === request.project ? current : null;
    const what = `The ${request.job.kind} ${this.nameOf(request.agent)} asked for`;
    if (view.state === "done") {
      request.state = "done";
      request.files = [...(this.studio.jobs.get(view.id)?.files || [])]; // where they are on this Mac: the agent reads them there
      if (room) this.note(room, `${what} is ready. It is on the Studio's wall of this project.`, { studio: view.id });
    } else {
      request.state = "failed";
      request.error = view.state === "stopped" ? STOPPED : view.error || "It did not say why.";
      if (room) this.note(room, `${what} could not be made: ${request.error}`, { studio: view.id });
    }
    this.#wake(request);
  }

  /** List local project assets and/or connected Higgsfield cloud library assets for an agent. */
  async library(room, { scope = "all", kind = "", limit = 15 } = {}) {
    const project = this.store.projects.get(room.project);
    if (!project) throw failure(400, "This chat has no project.");
    const max = Math.min(Math.max(Number(limit) || 15, 1), 30);
    const filterKind = ["picture", "video", "sound", "page"].includes(kind) ? kind : "";
    const local =
      scope === "higgsfield"
        ? []
        : this.studio
            .made(project)
            .filter((item) => !filterKind || item.kind === filterKind)
            .slice(0, max)
            .map((item) => ({ name: item.name, kind: item.kind, file: item.file, prompt: item.prompt, model: item.model, source: item.source || "chat", ts: item.ts }));
    let cloud = { ready: false, items: [], note: "" };
    if (scope !== "project") {
      try {
        const lib = await this.studio.cloudLibrary("higgsfield", { limit: max });
        cloud = {
          ready: lib.ready,
          note: lib.note || "",
          items: (lib.items || []).filter((item) => !filterKind || item.kind === filterKind).slice(0, max),
        };
      } catch (err) {
        cloud = { ready: false, items: [], note: String(err?.message || err) };
      }
    }
    return { project: project.name, local, cloud };
  }

  /** How a request stands, for the agent that made it in this chat. Waits a moment while it is still open. */
  async status(member, room, id, worker = "") {
    const request = this.requests.get(String(id || "")) || this.#fromBefore(this.studio.askedFor(String(id || "")));
    if (!request && !this.studio.lostAt && !this.studio.unread) throw failure(404, UNKNOWN);
    if (!request || request.agent !== member.id || request.room !== room.id || !request.project || request.project !== room.project || request.worker !== (worker || "")) {
      throw failure(404, "That request is not known here. Do not order it again.");
    }
    return this.#said(request, true);
  }

  #wake(request) {
    for (const wake of [...request.waiters]) wake();
  }

  /** What the agent is told. `wait`: first give you, and the job, a moment. */
  async #said(request, wait) {
    const open = () => ["asked", "making"].includes(request.state);
    for (const until = Date.now() + (wait ? this.waitMs : 0); open() && Date.now() < until; ) {
      await new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          request.waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, Math.max(1, until - Date.now()));
        request.waiters.add(wake);
      });
    }
    if (this.store.rooms.get(request.room)?.project !== request.project) throw failure(404, "That request is not known here. Do not order it again.");
    const words = {
      asked: `${this.you} was asked, with the model and the price. Nothing is ordered until ${this.you} says yes. Look again with this request's id. Do not ask for the same thing a second time.`,
      making: `${request.free ? "" : `${this.you} said yes. `}It is being made now. Look again in a moment with this request's id.`,
      done: `It is made. ${request.files.length > 1 ? "The files" : "The file"}: ${request.files.join(", ")}`,
      failed: `It could not be made: ${request.error}`,
      gone: `It is over, and ${this.you} took it off the Studio's wall. Do not ask for it again unless ${this.you} asks you to.`,
      off: `${SWITCHED_OFF} Do not ask for it again unless ${this.you} asks you to.`,
      refused: `${this.you} said no to this. Do not ask for it again unless ${this.you} asks you to.`,
    }[request.state];
    return { request: request.id, state: request.state, job: request.jobId, files: request.files, error: request.error, words };
  }
}
