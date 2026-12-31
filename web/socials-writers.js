// Drafts written by your agents, in the Socials deck: a post about something a feed shows.
//
// - Every video, post and trend of a feed has one Draft button. Its list says who writes and asks for which
//   network: the one whose tab is open comes first. It also holds "Write it yourself": then the editor opens with
//   its address in it.
// - What you asked stands on top of that network's Drafts until it is written: who writes, for which network, about what. It
//   can be stopped. One that failed says why, and can be asked again or taken off. An agent that has to ask
//   for your OK first (to look something up, say) says so on its card, and the card leads to the question.
// - A draft an agent wrote says who wrote it and what it is about. The name opens the chat it was written in.
// - Who writes is remembered. Nothing is posted by any of this.
// - On LinkedIn an agent also drafts comments on posts by others (the desk's Comment): a comment is kept by the
//   post's address, and you post it yourself, under the post, on LinkedIn.
// The server side is server/socials-writers.mjs. What an agent is asked is in server/prompts.mjs.
import { NETWORKS } from "/socials-rules.js";
import { aboutWords } from "/feeds-rules.js";

/**
 * `kit`: what the tab lends: el, cls, api, openMenu and mark (the page's own helpers; mark(id) is an agent's
 * face), prefs and savePrefs (your picks), agents() (the agents that can be asked now), nameOf(id), projectOf(id),
 * redraw() (draw the deck again), flash(words, fade) (a line for you; with fade it goes by itself), write(item)
 * (take something into the editor, to write about it yourself), front() (the network whose tab is open),
 * waitsForYou(room, agent) (does that agent wait for your OK in that chat?), openChat(room, message) and
 * openBrief(project).
 */
export function createWriters({ el, cls, api, openMenu, mark, prefs, savePrefs, agents, nameOf, projectOf, redraw, flash, write, front = () => "", waitsForYou, openChat, openBrief, draftProject = () => "", visibleProject = () => true }) {
  // Where drafts are asked (a chat in a project of its own, both "" until the first one), and what waits.
  // `receipts` and `voice`: yours, or the starter while you kept none (`receiptsStarter`, `voiceStarter`).
  const desk = { project: "", room: "", requests: new Map(), comments: new Map(), receipts: [], receiptsStarter: false, voice: "", voiceStarter: false };
  const networkName = (id) => NETWORKS[id]?.name || id;

  async function load() {
    try {
      const said = await api("/api/socials-writers");
      Object.assign(desk, { project: said.project, room: said.room, requests: new Map(said.requests.map((request) => [request.id, request])), comments: new Map((said.comments || []).map((comment) => [comment.key, comment])) });
      const mine = await api("/api/socials-receipts");
      Object.assign(desk, { receipts: mine.receipts, receiptsStarter: mine.starter === true });
      // A server from before your voice was kept says nothing of it: the desk goes on without.
      try {
        const said = await api("/api/socials-voice");
        Object.assign(desk, { voice: said.voice, voiceStarter: said.starter === true });
      } catch {
        // no voice to show
      }
    } catch (err) {
      flash(`Could not see what your agents are writing. ${err.message}`);
    }
    redraw();
  }

  /** The server says a request changed, or is over (its draft is there, or it was stopped). */
  function onEvent(said) {
    if (said.gone) desk.requests.delete(said.id);
    else desk.requests.set(said.id, said);
    // The first one ever, asked from another window: where drafts are asked is read now.
    if (!said.gone && !desk.project) return void load();
    redraw();
  }

  /** An agent wrote a comment (another take replaces the one before). */
  function onComment(said) {
    desk.comments.set(said.key, said);
    redraw();
  }

  /** Who writes: the one you picked, while it can be asked. Otherwise the first agent that can. */
  function writer() {
    const ready = agents();
    return ready.find((agent) => agent.id === prefs.socials.writer) || ready[0] || null;
  }

  async function ask(body) {
    try {
      const project = body.as === "comment" || body.post ? "" : draftProject();
      const said = await api("/api/socials-writers", project ? {...body,project} : body);
      Object.assign(desk, { project: said.project, room: said.room });
      desk.requests.set(said.request.id, said.request);
      // Asked for another network than the one in front: its card stands on that network's board, so a line
      // says where. (That network's tab shows that it is being written.)
      const there = said.request.for;
      flash(there && there !== front() && said.request.as !== "comment" ? `${nameOf(said.request.agent)} writes it for ${networkName(there)}. It will stand in ${networkName(there)}'s Drafts.` : "", true);
    } catch (err) {
      flash(err.message);
    }
    redraw();
  }

  /** Stop a request, ask again for one that failed, or take that one off. */
  async function change(request, what) {
    try {
      const said = await api(`/api/socials-writers/${request.id}/${what}`, {});
      if (said.request) desk.requests.set(said.request.id, said.request);
      flash("");
    } catch (err) {
      // It is over already: the card goes.
      if (/not here any more/.test(err.message)) desk.requests.delete(request.id);
      else flash(err.message);
    }
    redraw();
  }

  // ---------------------------------------------------------------- the Draft button of what a feed shows
  /** The list of a Draft button: which network the post is for, writing it yourself, and who writes. */
  function menu(anchor, column, item) {
    const who = writer();
    const more = [
      // A trend is only a name: there is nothing of it to take into the box.
      item.kind === "trend" ? null : { label: "Write it yourself", hint: "The editor opens with its address in it", run: () => write(item) },
      who && agents().length > 1 ? { label: "Another writer", hint: `${who.name} writes now`, run: () => writersMenu(anchor, () => menu(anchor, column, item)) } : null,
    ].filter(Boolean);
    openMenu(anchor, [
      { title: who ? `${who.name} writes a post about it, for` : "None of your agents is ready to write" },
      // The network whose tab is open comes first: a post about it is most often for there.
      ...(who ? [...Object.keys(NETWORKS)].sort((a, b) => Number(b === front()) - Number(a === front())).map((id) => ({ label: networkName(id), run: () => void ask({ agent: who.id, for: id, column: column.id, item: item.id }) })) : []),
      ...(more.length ? ["-", ...more] : []),
    ]);
  }

  /** Who writes your drafts. After the pick the list it came from is back, to say which network. */
  function writersMenu(anchor, back) {
    const who = writer();
    openMenu(anchor, [
      { title: "Who writes your drafts" },
      ...agents().map((agent) => ({
        label: agent.name,
        on: agent.id === who?.id,
        run: () => {
          prefs.socials.writer = agent.id;
          savePrefs();
          back();
        },
      })),
    ]);
  }

  // ---------------------------------------------------------------- in Drafts
  const act = (label, run, title = "") => el("button", { type: "button", class: "btn post-act", title: title || null, onclick: run }, label);

  /** What was asked and is not written yet: who writes, for which network, about what. */
  function requestCard(request) {
    const name = nameOf(request.agent);
    const failed = request.state === "failed";
    // The agent stopped to ask for your OK (to look something up, to run something): nothing moves until you answer.
    const asks = request.state === "writing" && waitsForYou(request.room, request.agent);
    const stop = act("Stop", () => void change(request, "stop"), "It is not written, and no draft comes of it");
    return el(
      "article",
      { class: cls("post-card", "is-request", `is-${request.state}`, asks && "is-asking"), "data-request": request.id },
      el("p", { class: "post-by" }, mark(request.agent), el("b", { text: failed ? `${name} could not write it` : asks ? `${name} waits for your OK` : request.state === "waiting" ? `${name} writes it next` : `${name} is writing` }), failed || asks ? null : el("i", { class: "post-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i"))),
      el("p", { class: "post-about", text: `${request.again ? "Another take" : "A post"} for ${networkName(request.for)}, about ${aboutWords(request.about)}` }),
      failed ? el("p", { class: "post-problem", text: request.error }) : null,
      el("div", { class: "post-acts" }, failed ? [act("Ask again", () => void change(request, "again")), act("Take off", () => void change(request, "remove"))] : asks ? [act("Answer", () => openChat(request.room), "Open the chat: its question is there"), stop] : stop),
    );
  }

  /** The cards of what is asked for `network`: the newest on top. (A comment stands under its post, not in Drafts.) */
  const pending = network => [...desk.requests.values()].filter(request =>
    request.for === network && request.as !== "comment" && visibleProject(request));
  const cards = network => pending(network).reverse().map(requestCard);

  // ---------------------------------------------------------------- comments on posts by others (LinkedIn's desk)
  /** Who writes your comments: the one you picked for them while it can be asked, else who writes your drafts. */
  function commentWriter() {
    return agents().find((agent) => agent.id === prefs.socials.commentWriter) || writer();
  }
  /** The agents that can write a comment now, each with its model: to pick from. `run(agent)`: after the pick. */
  function commentWritersMenu(anchor, run = () => {}) {
    const who = commentWriter();
    openMenu(anchor, [
      { title: "Who writes your comments" },
      ...agents().map((agent) => ({
        label: agent.name,
        hint: agent.modelLabel || "",
        on: agent.id === who?.id,
        run: () => {
          prefs.socials.commentWriter = agent.id;
          savePrefs();
          redraw();
          run(agent);
        },
      })),
    ]);
  }
  /**
   * Ask who writes your comments for a comment on what a column shows. `take`: your own take on the post, in a
   * few words: the comment is written from it.
   */
  function askComment(column, item, { take = "" } = {}) {
    const who = commentWriter();
    if (!who) return void flash("None of your agents is ready to write. Look under Agents.");
    void ask({ agent: who.id, for: item.network, column: column.id, item: item.id, as: "comment", ...(take.trim() ? { take: take.trim() } : {}) });
  }
  /** Your receipts: true things from your work, one a line, the only facts about you a comment may use. */
  const receipts = () => desk.receipts;
  /** Your voice: how you write and what you think, as every request for a comment carries it. */
  const voice = () => ({ words: desk.voice, starter: desk.voiceStarter });
  const receiptsStarter = () => desk.receiptsStarter;
  /** Keep your voice. Gives true when it was kept. */
  async function saveVoice(words) {
    try {
      const said = await api("/api/socials-voice", { voice: words });
      Object.assign(desk, { voice: said.voice, voiceStarter: said.starter === true });
      flash("");
      redraw();
      return true;
    } catch (err) {
      flash(err.message);
      return false;
    }
  }
  /** Keep your receipts (`words`: one a line). Gives true when they were kept. */
  async function saveReceipts(words) {
    try {
      const said = await api("/api/socials-receipts", { receipts: words });
      Object.assign(desk, { receipts: said.receipts, receiptsStarter: said.starter === true });
      flash("");
      redraw();
      return true;
    } catch (err) {
      flash(err.message);
      return false;
    }
  }

  /** The comment written on the post at `url`, and the request for one that is not written yet. */
  const commentOf = (url) => desk.comments.get(url) || null;
  const commentAsked = (url) => [...desk.requests.values()].reverse().find((request) => request.as === "comment" && request.about.url === url) || null;

  /** On a draft an agent wrote: who wrote it and for which network, and what it is about. Nothing for your own. */
  function lines(post) {
    if (!post.about) return post.by !== "you" ? [el("p", { class: "post-by", text: `Written by ${nameOf(post.by)}` })] : [];
    return [
      el("p", { class: "post-by" }, mark(post.by), el("span", {}, el("button", { type: "button", class: "link-btn post-made", title: "Open the chat where it was written", onclick: () => openChat(post.made.room, post.made.message) }, nameOf(post.by)), ` wrote it for ${networkName(post.for)}`)),
      el("p", { class: "post-about" }, "About ", post.about.url ? el("a", { class: "link-btn", href: post.about.url, target: "_blank", rel: "noopener", title: "Open it where it lives" }, aboutWords(post.about)) : aboutWords(post.about)),
    ];
  }

  /** One more draft about the same thing, by the same writer. */
  const another = (post) => act("Another take", () => void ask({ post: post.id }), `${nameOf(post.by)} writes one more about the same thing`);

  /**
   * While the project the drafts are asked in has no brief: where to say how you write. `any`: there is a draft
   * an agent wrote, or one is asked.
   */
  function note(any) {
    if (!desk.project || !(any || pending(front()).length) || projectOf(desk.project)?.hasBrief !== false) return null;
    return el("p", { class: "deck-note" }, "Your writers go by what the app knows about you. ", el("button", { type: "button", class: "link-btn", onclick: () => openBrief(desk.project) }, "Say how you write"));
  }

  /** How many drafts are being written for you for `network`, or wait their turn. One that failed is not counted. */
  const asked = network => pending(network).filter(request => request.state !== "failed").length;

  return { load, onEvent, onComment, menu, cards, lines, another, note, asked, askComment, commentWriter, commentWritersMenu, commentOf, commentAsked, receipts, receiptsStarter, saveReceipts, voice, saveVoice, writer, stop: (request) => change(request, "stop"), again: (request) => change(request, "again") };
}
