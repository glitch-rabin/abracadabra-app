// The Socials tab on the page: one network at a time, and an editor to make a post.
//
// - The top bar holds a tab per network: the ones you connected first (a green dot), then the others. The tab in
//   front shows its account, and a number says how many drafts wait there. The front tab is remembered.
// - A network is one board of three columns, in the order of the work:
//   Ideas: what that network shows. Its feeds stand in a row, one in front (web/socials-feeds.js). Each thing a
//   feed shows has a Draft button: one of your agents writes a post about it (web/socials-writers.js).
//   To post: your drafts, with New post, then what is scheduled.
//   Posted: what went out from here, and your own account's posts with their numbers when a feed reads them.
// - A post is made in the editor, beside its drafts. New post, Open on a draft, "Write it yourself" on an idea or a
//   file dropped on the window open it. It shows the post in the network's shape, its words, and the network's
//   own settings by name. "Post on" adds your other accounts. Closing it keeps what is in it as a draft.
// - Without a Zernio key the To post column shows the one step for it. With the key, a network without an account
//   shows Connect: the network's own page opens in your browser.
// - Nothing goes out by itself. Post and Schedule ask once more, with where it goes, before the server is told.
//   For TikTok you tick that you looked at the post and agree to TikTok's terms: TikTok takes no post without it.
// - TikTok's editor follows TikTok's own post screen, in its order: the title of slides, the description, how it
//   goes out (from here, or finished in the TikTok app), the sound, then who can watch it, what people may do and
//   the labels. Who can watch it is your own pick each time, never a preset; the choices are the ones TikTok says
//   the account has (the server asks, GET /api/socials-creator). The plan folds away once a draft has its pictures.
//   The preview shows a slide whole, follows the strip, and opens large on a press.
// - LinkedIn opens on Today in place of the board: today's post as LinkedIn shows it, three posts to comment on
//   with your agents' comments, and how your last post did; the board is one press away (web/socials-linkedin.js).
//   Its editor shows the post as LinkedIn's feed does, cut where "…see more" comes.
// What each network takes is in /socials-rules.js. The server goes by the same file (server/socials.mjs).
import { thumbnail as thumbnailURL } from "./ui/thumbnail.js";
import { POSTING_KEYS } from "./ui/part-guides.js";
import { NETWORKS, PLAN_KINDS, PLAN_MOST, TIKTOK_BRANDED, TIKTOK_MUSIC, TIKTOK_SEEN_BY, TIKTOK_TITLE, lettersOf, mediaKindOf, planLine, planNeeds, planOf, planWaits, problemsOf, stillToPick } from "/socials-rules.js";
import { KINDS, NETWORK_NAMES, PLACES } from "/feeds-rules.js";
import { agoWords, createFeedColumns } from "/socials-feeds.js";
import { createLinkedinDesk } from "/socials-linkedin.js";
import { createWriters } from "/socials-writers.js";
import { SLIDE_KINDS, SLIDE_MOST, madeOf, slideKey } from "/slide-rules.js";
import { draw as drawSlide, drawable, show as showSlide } from "/slides.js";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

/** "today, 18:30", "tomorrow, 09:00", "Thu 27 Nov, 09:00". */
export function whenWords(iso) {
  const then = new Date(iso);
  const now = new Date();
  const days = Math.round((new Date(then.getFullYear(), then.getMonth(), then.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : DAY.format(then);
  return `${day}, ${TIME.format(then)}`;
}

/** "X", "X and LinkedIn", "X, LinkedIn and TikTok". */
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] || "");

/** A time as the Mac's own time field takes it: "2026-11-25T09:00", in your own time. */
const fieldTime = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

const STATE_WORDS = { handing: "Submitting", sending: "Processing", scheduled: "Scheduled", published: "Published", inbox: "Finish in TikTok", failed: "Failed", unknown: "Check delivery", cancelled: "Cancelled" };
// The service's "posted" bucket includes attempts, even a private TikTok handoff.
// A timestamp is evidence of the attempt, never proof of publication.
function deliveryLabel(targets) {
  const states = new Set(targets.map(t=>t.state));
  if (states.has("unknown")) return "Check delivery";
  if (states.size===1) return STATE_WORDS[targets[0].state] || "Check delivery";
  if (states.has("published")) return "Partially published";
  if (states.has("failed")) return "Needs attention";
  if (states.has("inbox")) return "Finish in TikTok";
  return "Check delivery";
}
const ZERNIO = "https://zernio.com/dashboard";
/** What a post says to TikTok, before you pick: nobody is picked to watch it, and nothing is switched on for you (TikTok asks that of an app). */
const TIKTOK = { privacy: "", ai: false, comment: false, duet: false, stitch: false, inbox: false };
/** What TikTok shows on a post that promotes something. */
const PROMO_SHOWS = { open: "Say what it promotes.", brand: "TikTok shows “Promotional content” on it.", paid: "TikTok shows “Paid partnership” on it.", both: "TikTok shows “Paid partnership” on it." };
/** Every network that has a tab: the four the tab posts to, then the ones that only have feeds. */
const NETS = [...Object.keys(NETWORKS), ...Object.keys(NETWORK_NAMES).filter((id) => !NETWORKS[id])];
const netName = (id) => NETWORKS[id]?.name || NETWORK_NAMES[id] || id;
// Static brand paths (Simple Icons, CC0). LinkedIn and TikTok reuse the
// connected-tools resources. No tracking or remote icons on a board.
const networkPaths = {
  x: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
  instagram: "M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z",
  youtube: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z",
};
/** The kind of feed that reads your own account on a network: "" where there is none. */
const ownKindOf = (net) => Object.keys(KINDS).find((id) => KINDS[id].network === net && KINDS[id].needs === "handle") || "";
/** Where the picture or the video is the post, and the words are its caption. */
const MEDIA_FIRST = ["tiktok", "instagram"];

/**
 * `kit`: what the page lends this tab: $, el, fill, cls, icon, api, plural, openMenu and mark (the page's own
 * helpers; mark(id) is an agent's face), prefs and savePrefs (your picks), nameOf (an agent's name), agents() (the
 * agents that can be asked now), projects() and studioProject() (the Studio's project: where a file from your Mac
 * is kept), redrawSide() (draw the list on the side again), waitsForYou(room, agent) (does that agent wait for
 * your OK in that chat?), openChat(room, message), openBrief(project) and showBig(item, keys) (a picture in the
 * page's big view, with more keys in its bar).
 */
export function createSocials({ previewSettings, activeProject, selectProject, $, el, fill, cls, icon, api, plural, openMenu, copyText, mark, prefs, savePrefs, nameOf, agents, projects, studioProject, redrawSide, waitsForYou, openChat, openBrief, showBig, guide = null }) {
  const view = $("#socials");
  const deck = $("#deck");
  const form = $("#post");
  const input = $("#post-input");
  const nameInput = $("#post-name-input"); // the title of TikTok slides
  // `look`: what slides made in your template show of it (the handwritten tag, the kept outro picture: the server says).
  const about = { open: false, loaded: false, state: "key", problem: "", accounts: [], more: [], posts: new Map(), look: { tag: "", outro: null } };
  prefs.socials ||= {};
  prefs.socials.feed ||= {}; // per network: the feed that stands in front in Ideas
  // The editor: the post that is being made. `open`: it is in sight. `net`: the network it was opened in.
  // `editing`: the draft it holds, or "" for a new one. `step`: "" (writing), "post" (asked once more before it
  // goes out) or "time" (picking a time). `agreed`: for TikTok, you ticked that you looked at the post and agree
  // to TikTok's terms; asked again each time. `dirty`: something in it changed since it was opened or kept.
  // `plan`: for a TikTok, what kind it is, its hook and its script or slides (web/socials-rules.js), as it is being
  // written: lines may still be empty. `planKey` counts the times its shape changed, so it is drawn again only then.
  // `planOpen`: the plan is unfolded (it folds away once the draft has its pictures or its video). `at`: which of
  // its pictures the preview shows; for slides made in your template, which slide. `project`: where its slides are
  // drawn into (the draft's own, or the Studio's). `extra`: the parts of a point you opened that are still empty.
  const box = { open: false, net: "", editing: "", to: new Set(), media: [], tiktok: { ...TIKTOK }, step: "", agreed: false, busy: false, dirty: false, when: "", plan: null, planKept: null, planKey: 0, planOpen: false, at: 0, project: "", extra: new Set() };
  // What TikTok says the TikTok account in the editor may do, for pictures or a video (GET /api/socials-creator):
  // who may see a post, whether TikTok takes more posts now, which interactions are left on, which promotion
  // labels it has. `key`: for which account and kind it was asked. Until it is known the editor goes by its rules.
  const creator = { key: "", info: null };
  // The step for the key (what is typed stays over a redraw), and the shelf of the Studio's pictures.
  const setup = { wrong: "", saving: false, typed: "" };
  const expandedSetup = new Set();
  // Credentials stay one click away without competing with the primary writing action.
  function setupDisclosure(key, label, content) {
    const details = el("details", {class:"posting-access",open:expandedSetup.has(key)?"":null},
      el("summary",{},icon("plug",14),label,icon("down",13)),content);
    details.ontoggle=()=> {
      if (details.isConnected) details.open ? expandedSetup.add(key) : expandedSetup.delete(key);
    };
    return details;
  }
  function feedNode(column) {
    const node=feedColumns.node(column.id);
    const key=node?.querySelector(".feed-key");
    if (key && activeProject) {
      const holder=setupDisclosure("feed-"+column.id,"Connect "+netName(column.network)+" for ideas");
      key.replaceWith(holder);
      holder.append(key);
    }
    return node;
  }
  // `pick`: the shelf is open to pick a picture for a slide: { at, role } (role: "cover", "point" or "outro").
  const shelf = { open: false, project: "", items: [], loading: false, pick: null };
  // TikTok's trending tracks, to pick a sound from: the list of one country, as Zernio last gave it. `playing`: the
  // track whose preview is heard.
  const tracks = { open: false, country: prefs.socials.music || "US", items: [], loading: false, error: "", playing: "" };
  // What was drawn last: where each list stood is put back only while the same network is in front.
  const drawn = { net: "" };
  // Browsing across accounts never changes the project that owns a new draft.
  const scope = { all:false, account:"", last:"" };
  const current = () => activeProject?.();
  const projectName = id => projects().find(p=>p.id===id)?.name || (id ? "Original project" : "Unassigned");
  const visibleProject = post => !current() || scope.all || post.project === current().id;
  const scopeButton = el("button",{type:"button",id:"socials-scope","aria-haspopup":"menu",onclick:showScope});
  if (activeProject) $("#net-tabs").before(scopeButton);
  function showScope() {
    const p = current();
    openMenu(scopeButton,[
      {title:"Drafts & delivery"},
      ...projects().map(project=>({label:project.name,on:!scope.all && project.id===p?.id,
        run:()=>void chooseScope(project.id)})),
      "-",
      {label:"All accounts",hint:"Includes unassigned posts",on:scope.all,run:()=>void chooseScope("")},
    ]);
  }
  async function chooseScope(id) {
    if (box.open && !(await closeBox())) return;
    if (id) selectProject?.(id);
    scope.all = !id;
    scope.last = current()?.id;
    scope.account = "";
    shelf.project = "";
    drawn.net = "";
    render();
    redrawSide();
    scopeButton.focus();
  }
  // The feeds. They are lent the tab's own ways to draw again, to say something, and to take what a feed shows
  // into the editor. A feed that was just added comes to the front of its network's Ideas.
  const feedColumns = createFeedColumns({
    el,
    cls,
    icon,
    api,
    openMenu,
    copyText,
    redraw: () => about.open && (renderTop(), renderDeck()),
    draft: (anchor, column, item) => writers.menu(anchor, column, item),
    flash: (text) => flash(text),
    // The question about your topics, once you put it away, stays away.
    topicsOff: () => prefs.socials.noTopics === true,
    putTopicsOff: () => {
      prefs.socials.noTopics = true;
      savePrefs();
      renderDeck();
    },
    // A different handle would be saved but invisible in the selected account's
    // Delivery column. Keep the input open and explain which identity is active.
    profileIssue: (query) => {
      const account = selectedAccount("tiktok") || solo("tiktok");
      if (!account && accountsOn("tiktok").length > 1) return "Select your TikTok account in the sidebar first.";
      if (!account) return "";
      if (!account.handle) return "Reconnect TikTok to check the account handle.";
      const input = query.trim();
      const handle = input.match(/tiktok\.com\/@([\w.]+)/i)?.[1] || input.replace(/^@+/, "");
      return handle.toLowerCase() === account.handle.toLowerCase() ? "" :
        "Use @" + account.handle + " for this account, or switch accounts first.";
    },
    added: (column) => {
      if (KINDS[column.kind]?.needs === "handle") return; // your own account: it shows as Posted
      prefs.socials.feed[column.network] = column.id;
      savePrefs();
    },
  });
  // What your agents write: the list of a Draft button, and what is asked and not written yet.
  const writers = createWriters({ el, cls, api, openMenu, mark, prefs, savePrefs, agents, nameOf,
    draftProject: () => current()?.id, visibleProject,
    projectOf: (id) => projects().find((project) => project.id === id), redraw: () => about.open && (renderTop(), renderDeck()), flash: (text, fade) => flash(text, fade), write: (item) => void writeAbout(item), front: () => front(), waitsForYou, openChat, openBrief });
  // LinkedIn's desk: your score, Engage and Learn, and the post as LinkedIn's feed shows it in the editor.
  const linkedin = createLinkedinDesk({
    el,
    cls,
    icon,
    api,
    copyText,
    openMenu,
    feeds: feedColumns,
    writers,
    nameOf,
    edit: (post) => void edit(post),
    newPost: () => void newPost(),
    at: (iso) => whenWords(iso),
    prefs,
    savePrefs,
    redraw: () => {
      if (!about.open) return;
      renderTop();
      renderDeck();
      if (box.open) renderBox();
    },
    flash: (text, fade) => flash(text, fade),
    connect: (network) => void connectTo(network),
    when: (iso) => agoWords(iso),
  });

  const accountOf = (id) => about.accounts.find((account) => account.id === id);
  const accountsOn = (net) => about.accounts.filter((account) => account.network === net);
  const solo = net => accountsOn(net).length === 1 ? accountsOn(net)[0] : null;
  const selectedAccount = net => accountsOn(net).find(a=>a.id===scope.account);
  const matchesAccount = (post,net) => {
    const account = selectedAccount(net);
    if (!account) return true;
    if (post.targets.length) return post.targets.some(t=>t.account===account.id);
    return !post.to.length || post.to.includes(account.id);
  };
  /** An account as you know it: its handle, or its name where it has none. */
  const handleOf = (account) => (account.handle ? `@${account.handle}` : account.name);
  /** An account's name on a button: its network, and its own name where you have two on one network. */
  const labelOf = (account) => (accountsOn(account.network).length > 1 ? `${NETWORKS[account.network].name} ${handleOf(account)}` : NETWORKS[account.network].name);
  const destination = account => [netName(account.network),handleOf(account)].filter(Boolean).join(" ");
  const picked = () => about.accounts.filter((account) => box.to.has(account.id));
  /** The plan as it is kept: clean, without its empty lines. Null: there is none. */
  const planNow = () => (box.net === "tiktok" ? planOf(box.plan) : null);
  /** Is anything written in the plan? Its kind alone is nothing yet. */
  const planned = () => {
    const plan = planNow();
    if (madeOf(plan)) return Boolean(plan.hook || plan.sound || plan.slides.some((slide) => slide.top || slide.title || slide.words || slide.prompt || slide.after || slide.pictures?.length));
    return Boolean(plan && (plan.hook || plan.script.length || plan.slides.length || plan.sound));
  };
  const anything = () => Boolean(input.value.trim() || box.media.length || planned());
  // A plan is TikTok's: in another network's editor it is left as it is (not sent), in TikTok's it is kept or taken off.
  const draft = () => ({ text: input.value, to: picked().map((account) => account.id), media: box.media.map(({ project, file }) => ({ project, file })), options: { tiktok: box.tiktok }, for: box.net, ...(box.net === "tiktok" ? { plan: planNow() } : {}), ...(box.project ? { project: box.project } : {}) });
  const inTheWay = () => problemsOf({ text: input.value, media: box.media, to: picked().map((account) => account.id), options: { tiktok: box.tiktok } }, about.accounts, creator.info ? { [creator.info.account]: creator.info } : {});
  /** What you still pick before it goes out (who can watch a TikTok, what it promotes): no fault of the post. */
  const toPick = () => stillToPick({ to: picked().map((account) => account.id), options: { tiktok: box.tiktok } }, about.accounts);
  const srcOf = (item) => `/api/projects/${encodeURIComponent(item.project)}/artifact?path=${encodeURIComponent(item.file)}`;
  /** Slides made in your template (web/slide-rules.js): the plan in the editor holds them, and this page draws them. */
  const madeNow = () => box.net === "tiktok" && madeOf(box.plan);
  const lookNow = () => about.look || { tag: "", outro: null };

  /** The networks in the order of their tabs: the ones you connected first. */
  const tabs = () => [...NETS.filter((id) => accountsOn(id).length), ...NETS.filter((id) => !accountsOn(id).length)];

  /** The network in front: the one you picked last, else the first you connected, else the first that has a feed. */
  function front() {
    if (NETS.includes(prefs.socials.net)) return prefs.socials.net;
    const order = tabs();
    return order.find((id) => accountsOn(id).length) || order.find((id) => feedColumns.list(id).length) || order[0];
  }

  /**
   * Is a post one of `net`'s? What went out or is scheduled: where it went. A draft: its accounts' networks, and
   * the one it was written for. A draft that is nobody's yet shows on every network you can post to: it is not lost.
   */
  function belongs(post, net) {
    if (post.targets.length) return post.targets.some((target) => target.network === net);
    const nets = new Set(post.to.map((id) => accountOf(id)?.network).filter(Boolean));
    if (post.for) nets.add(post.for);
    return nets.size ? nets.has(net) : Boolean(NETWORKS[net]);
  }

  /** How many drafts wait on a network: yours, your agents', and the ones being written. */
  const waiting = (net) => [...about.posts.values()].filter((post) => post.where === "draft" && visibleProject(post) && matchesAccount(post,net) && belongs(post, net)).length + writers.asked(net);

  let fading = 0;
  /** Say something at the foot of the tab. `fade`: it is only news, and goes by itself. */
  function flash(text, fade = false) {
    const node = $("#post-flash");
    node.textContent = text || "";
    node.hidden = !text;
    clearTimeout(fading);
    if (text && fade) fading = setTimeout(() => node.textContent === text && flash(""), 4000);
  }

  // ---------------------------------------------------------------- loading, and what the server tells
  async function load(fresh = false) {
    try {
      const said = await api(`/api/socials${fresh ? "?fresh=1" : ""}`);
      Object.assign(about, { loaded: true, state: said.state, problem: said.problem, accounts: said.accounts, more: said.more, look: said.look || about.look });
      about.posts = new Map(said.posts.map((post) => [post.id, post]));
      for (const post of about.posts.values()) drawSoon(post);
      // An account that is gone from Zernio is no longer picked.
      for (const id of [...box.to]) if (about.accounts.length && !accountOf(id)) box.to.delete(id);
    } catch (err) {
      flash(`Could not open Socials. ${err.message}`);
    }
    render();
    redrawSide();
  }

  /** A post changed on the server, or left the list. Or an account was connected: your accounts are read again. */
  function onEvent(said) {
    if (said.accounts) return void load();
    const { look, ...post } = said;
    // What slides show of your template changed (an outro picture was kept): every made draft is looked at again.
    const newLook = look && JSON.stringify(look) !== JSON.stringify(about.look);
    if (look) about.look = look;
    if (post.gone) about.posts.delete(post.id);
    else about.posts.set(post.id, post);
    // The draft in the editor got a slide drawn: its pictures are those drawings.
    if (box.open && box.editing === post.id && madeOf(post.plan)) box.media = post.media.map((item) => ({ ...item }));
    if (newLook) for (const one of about.posts.values()) drawSoon(one);
    else drawSoon(post);
    // A second window may have submitted this draft. Never silently fork a new draft
    // that can be posted by the old confirmation in this window.
    if (box.editing === post.id && (post.gone || post.where !== "draft")) {
      box.step="";
      box.agreed=false;
      clearTimeout(keepTimer);
      box.closedElsewhere=true;
      if (!box.busy) flash("This draft was removed or submitted. Keep any unsent edits as a new draft.");
    }
    if (!about.open) return;
    render();
  }

  // ---------------------------------------------------------------- the networks, as tabs
  /** Bring a network to the front. What is in the editor is kept as a draft first. */
  async function go(net) {
    if (net === front()) return;
    if (box.open && !(await closeBox())) return;
    scope.account = "";
    prefs.socials.net = net;
    savePrefs();
    render();
    redrawSide();
  }

  function networkMark(net) {
    if (net === "tiktok" || net === "linkedin") {
      return el("img", { class: "net-logo", "data-brand": net, src: "/icons/tools/" + net + ".svg", alt: "", draggable: "false", width: 16, height: 16 });
    }
    if (!Object.hasOwn(networkPaths,net)) return null;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns,"svg");
    for (const [key,value] of Object.entries({class:"net-logo","data-brand":net,"aria-hidden":"true",width:16,height:16,viewBox:"0 0 24 24",fill:"currentColor"})) {
      svg.setAttribute(key,value);
    }
    const path = document.createElementNS(ns,"path");
    path.setAttribute("d",networkPaths[net]);
    svg.append(path);
    return svg;
  }

  // Moving focus deliberately leaves the editor alone. Enter or Space
  // activates a tab with the same draft handling as a pointer click.
  function moveNet(event) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const row = [...event.currentTarget.parentElement.querySelectorAll(".net-tab")];
    const at = row.indexOf(event.currentTarget);
    const next = {ArrowRight:(at+1)%row.length, ArrowLeft:(at+row.length-1)%row.length,
      Home:0, End:row.length-1}[event.key];
    if (typeof next !== "number") return;
    event.preventDefault();
    event.stopPropagation();
    row[next].focus({preventScroll:true});
    row[next].scrollIntoView({block:"nearest", inline:"nearest"});
  }

  function tabNode(net) {
    const mine = accountsOn(net);
    const on = mine.length > 0;
    const inFront = net === front();
    const count = waiting(net);
    // Of those, the ones an agent is writing now: the tab shows it, whichever board is open.
    const writing = writers.asked(net);
    const drafts = count - writing;
    const title = on ? `${netName(net)}: ${mine.map(handleOf).join(", ")}` : NETWORKS[net] ? `${netName(net)} is not connected yet` : `${netName(net)}: ideas only`;
    const status = writing ? `${drafts ? `${plural(drafts, "draft")} here, ` : ""}${writing} being written` : `${plural(count, "draft")} waiting here`;
    return el(
      "button",
      { type: "button", role: "tab", class: cls("btn net-tab", !on && "is-off"), "data-net": net, "aria-selected": String(inFront),
        "aria-label": count ? title + ", " + status : title, "aria-controls": "deck", tabindex: inFront ? "0" : "-1",
        title, onkeydown:moveNet, onclick: () => void go(net) },
      el("span", {class:"net-mark","aria-hidden":"true"}, networkMark(net), el("i", { class: cls("net-dot", on && "is-on") })),
      el("b", { text: netName(net) }),
      inFront && on ? el("span", { class: "net-handle", text: selectedAccount(net) ? handleOf(selectedAccount(net)) : mine.length===1 ? handleOf(mine[0]) : plural(mine.length,"account") }) : null,
      count ? el("span", { class: "net-count", text: String(count), title: status }) : null,
      writing ? el("i", { class: "post-dots net-writing", "aria-hidden": "true" }, el("i"), el("i"), el("i")) : null,
    );
  }

  // ---------------------------------------------------------------- the board
  const pic = (item, name = "post-pic") =>
    item.kind === "video"
      ? el("span", { class: cls(name, "is-video") }, el("video", { src: srcOf(item), muted: "", preload: "metadata", playsinline: "", tabindex: "-1" }), icon("play", 12))
      : el("span", { class: name }, el("img", { src: thumbnailURL(srcOf(item), item), alt: item.name, loading: "lazy", decoding: "async" }));

  function targetLine(post, target) {
    const words = [STATE_WORDS[target.state] || "Check delivery", ["failed","unknown"].includes(target.state) && target.error].filter(Boolean).join(" · ");
    return el(
      "li",
      { class: `post-target is-${target.state}` },
      el("i", { class: "post-dot", "aria-hidden": "true" }),
      el("b", { text: destination(target), title: destination(target) }),
      el("span", { class: "post-state", text: words }),
      target.state === "published" && target.url ? el("a", { class: "link-btn post-open", href: target.url, target: "_blank", rel: "noopener", title: `Open the post on ${NETWORKS[target.network]?.name || target.network}` }, "Open") : null,
    );
  }

  // Keep the network name for assistive technology. A missing account never
  // borrows the network or handle of the currently selected tab.
  function draftDestinations(ids) {
    if (!ids.length) return el("p", { class: "post-to-line", text: "No account picked yet" });
    return el("p", { class: "post-to-line draft-destinations" }, ids.map((id, index) => {
      const account = accountOf(id);
      const mark = account && networkMark(account.network);
      const prefix = index === 0 ? "To " : index === ids.length - 1 ? " and " : ", ";
      const name = account && handleOf(account);
      return el("span", { class: "draft-account", title: account && destination(account) },
        el("span", { class: "post-prefix", text: prefix + (mark && name ? netName(account.network) + " " : "") }),
        mark, el("span", { text: !account ? "Unavailable account" : mark && name ? name : destination(account) }));
    }));
  }

  function receiptDialog(post, resolve) {
    const rows=post.targets.filter(t=>t.state===(resolve?"unknown":"published"));
    if (!rows.length) return;
    const dialog=el("dialog",{class:"receipt-dialog","aria-labelledby":"receipt-title"});
    const title=el("h2",{id:"receipt-title",text:resolve?"Check delivery":"Record a result"});
    const status=el("small",{role:"status"});
    const field=(label,control)=>el("label",{},label,control);
    const account=el("select",{},rows.map(t=>el("option",{value:t.account,text:destination(t)})));
    const outcome=el("select",{},el("option",{value:"",text:"Select a result"}),
      el("option",{value:"published",text:"I found the published post"}),
      el("option",{value:"inbox",text:"It reached the TikTok inbox"}),
      el("option",{value:"absent",text:"I confirmed it was never submitted"}));
    const note=el("textarea",{rows:3,maxlength:1500,placeholder:"What did you learn? What should change next time?"});
    const metric=el("input",{type:"text",maxlength:80,placeholder:"Profile visits"});
    const value=el("input",{type:"text",maxlength:80,placeholder:"42"});
    const source=el("input",{type:"text",maxlength:300,placeholder:"Post insights · first seven days"});
    const checked=el("input",{type:"checkbox"});
    const requestId=crypto.randomUUID();
    const records=el("div",{class:"receipt-records"});
    function update(){
      const target=rows.find(t=>t.account===account.value);
      outcome.options[2].disabled=target.network!=="tiktok";
      outcome.value="";
      checked.checked=false;
      records.replaceChildren(...(post.outcomes||[]).filter(o=>o.account===account.value).map(o=>el("p",{},
        el("small",{text:[whenWords(o.at),o.metric,o.value,o.source].filter(Boolean).join(" · ")}),o.note)));
    }
    account.onchange=update;update();
    const cancel=el("button",{type:"button",class:"btn",onclick:()=>dialog.close()},"Cancel");
    const save=el("button",{type:"button",class:"btn",onclick:async()=>{
      if(resolve && (!checked.checked||!outcome.value)){status.textContent="Check the account and select a result.";return}
      save.disabled=true;
      const fields=resolve?{account:account.value,outcome:outcome.value,checked:true}:
        {requestId,post:post.id,account:account.value,metric:metric.value,value:value.value,source:source.value,note:note.value,remember:checked.checked};
      try{
        const stored=await api(resolve?"/api/socials-posts/"+post.id+"/resolve":"/api/projects/"+encodeURIComponent(post.project)+"/social-results",fields);
        about.posts.set(stored.id,stored);
        dialog.close();renderDeck();
        flash(resolve?"Delivery updated. Nothing was sent.":"Result saved in Growth.",true);
      }catch(err){status.textContent=err.message;save.disabled=false}
    }},resolve?"Update receipt":"Save result");
    dialog.append(title,el("p",{text:projectName(post.project)+" · "+whenWords(post.sentAt)}),
      field("Account",account),records);
    if(resolve)dialog.append(field("What happened?",outcome),
      el("label",{class:"receipt-check"},checked,"I checked the destination. This step sends nothing."));
    else dialog.append(field("Learning",note),el("div",{class:"receipt-metrics"},field("Metric",metric),field("Value",value)),
      field("Source and period",source),el("label",{class:"receipt-check"},checked,"Also save this learning to project memory"));
    dialog.append(status,el("footer",{},cancel,save));
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
  }

  function card(post) {
    // A planned TikTok leads with its hook until there are slides or a clip to show.
    const plan = post.plan || null;
    const needs = post.where === "draft" ? planNeeds(plan, post.media) : [];
    const words = (post.media.length ? post.options?.tiktok?.title || post.text.trim() : "") || plan?.hook || post.text.trim();
    const act = (label, run, more = {}) => el("button", { type: "button", class: "btn post-act", onclick: run, ...more }, label);
    const live = post.targets.some((target) => ["handing", "sending", "scheduled"].includes(target.state));
    const inEditor = box.open && post.id === box.editing;
    const unknown = post.targets.some(t=>t.state==="unknown");
    const decision=post.studioReview?.pair;
    return el(
      "article",
      { class: cls("post-card", `is-${post.where}`, inEditor && "is-editing"), "data-id": post.id },
      post.where === "draft" && draftDestinations(post.to),
      post.where === "scheduled" ? el("p", { class: "post-when" }, el("span",{class:"post-prefix",text:"Goes out "}), el("time",{datetime:post.when,text:whenWords(post.when)})) : null,
      el("p", { class: cls("post-words", !words && "is-none"), text: words || "No words" }),
      post.media.length ? el("div", { class: "post-pics" }, post.media.slice(0, 4).map((item) => pic(item)), post.media.length > 4 ? el("span", { class: "post-pic post-pic-more", text: `+${post.media.length - 4}` }) : null) : null,
      el("div", { class: "post-meta" },
        plan && el("p", { class: "post-kind", text: planLine(plan) }),
        decision && el("p",{class:"post-by",text:(post.replaced?"Original choice · ":"")+decision.choice+" · "+decision.reason}),
        post.studioReview ? el("p", { class: "post-by", text: "From Studio · " + projectName(post.project) }) :
          scope.all && el("p", { class: "post-by", text: projectName(post.project) }),
        ...writers.lines(post),
      ),
      post.where === "draft"
        ? [
            needs.length ? el("p", { class: "post-needs" }, needs.map((need) => el("span", { class: cls("post-need", need.ok && "is-ok") }, need.ok ? icon("check", 11) : el("i", { class: "post-need-open", "aria-hidden": "true" }), need.what))) : null,
            // A script that waits for its clip is no fault: the list above says what it needs.
            !planWaits(plan, post.media) && post.problems.length && (words || post.media.length) ? el("p", { class: "post-problem", text: post.problems[0].words }) : null,
          ]
        : post.targets.every((target) => target.state === "scheduled")
          ? // All of it waits for the time the card names at its top: the networks are said once.
            el("p", { class: "post-to-line", text: `To ${listOf(post.targets.map(destination))}` })
          : el(
              "ul",
              { class: "post-targets" },
              post.targets.map((target) => targetLine(post, target)),
            ),
      post.where === "posted" && !live ? el("p", { class: "post-to-line" },
        el("span",{class:post.targets.length>1?"delivery-summary":"post-prefix",text:deliveryLabel(post.targets)+" · "}),
        el("time",{datetime:post.sentAt,text:whenWords(post.sentAt),title:"Submitted "+whenWords(post.sentAt)})) : null,
      post.targets.some(t=>t.state==="unknown") && el("p",{class:"post-problem",text:"Check the destination before retrying. It may already be live."}),
      el(
        "div",
        { class: "post-acts" },
        // Your word on an agent's draft: the agents read it before they write the next one.
        post.where === "draft" && post.about
          ? [
              act("Good", () => void change(`/api/socials-posts/${post.id}/verdict`, { verdict: post.verdict === "good" ? "" : "good" }), { "aria-pressed": String(post.verdict === "good"), title: "Write more like this" }),
              act("Not for us", () => void change(`/api/socials-posts/${post.id}/verdict`, { verdict: "no" }), { title: "It leaves Drafts, and the agents write less like it" }),
            ]
          : null,
        post.where === "draft" ? [
          act(inEditor ? "In the editor" : "Open", () => void edit(post), { "data-post-action":"edit", disabled: inEditor ? "" : null, title: inEditor ? null : "Edit, schedule or publish this post" }),
          post.about ? writers.another(post) : null,
          act("Remove", () => void change(`/api/socials-posts/${post.id}/remove`), { "data-post-action":"remove", title:"Remove this draft" }),
        ] : null,
        post.where === "scheduled" ? act("Take back", () => void change(`/api/socials-posts/${post.id}/cancel`), { title: "It comes off the schedule, and it is a draft again" }) : null,
        post.sourceRoom && act("Source chat",()=>openChat(post.sourceRoom)),
        post.where==="posted" && !live && unknown && act("Check delivery",()=>receiptDialog(post,true)),
        post.where==="posted" && !live && post.project && post.targets.some(t=>t.state==="published") &&
          act(post.outcomes?.length?"Results · "+post.outcomes.length:"Log result",()=>receiptDialog(post,false)),
        // An unknown attempt stays blocked until the operator checks the actual destination.
        post.where === "posted" && !live && !unknown && post.targets.some((target) => !["published", "inbox"].includes(target.state)) ? act("Draft it again", () => void change(`/api/socials-posts/${post.id}/again`), { "data-post-action": "retry", title: "Make a draft for destinations without confirmed delivery" }) : null,
        post.where === "posted" && !live && !unknown ? act("Take off the list", () => void change(`/api/socials-posts/${post.id}/remove`), { "data-post-action":"remove", title: "Remove from this list only. Published posts stay online." }) : null,
      ),
    );
  }

  const countNode = (n) => (n ? el("span", { class: "deck-count", text: String(n) }) : null);

  /** Ideas: the network's feeds in a row, one in front, and what reading them has cost. */
  function ideasNode(net, ideas) {
    const adding = feedColumns.adder(net);
    const shown = ideas.find((column) => column.id === prefs.socials.feed[net]) || ideas[0] || null;
    const sums = feedColumns.sums(net);
    const pick = (id) => {
      prefs.socials.feed[net] = id;
      savePrefs();
      renderDeck();
    };
    return el(
      "section",
      { class: "deck-ideas", "data-part": "ideas", "aria-label": "Ideas" },
      el(
        "div",
        { class: "ideas-bar" },
        el("h2", { class: "ideas-name", text: "Ideas" }),
        // What reading has cost. At X it is money, with a limit you set: the line lists the limits.
        sums
          ? net === "x"
            ? el("button", { type: "button", class: "link-btn ideas-cost", id: "feeds-link", "aria-haspopup": "menu", title: "What reading X has cost today, by this app's own count, against the limit you set. Press to change the limit.", onclick: (event) => feedColumns.sumsMenu(event.currentTarget) }, sums)
            : el("span", { class: "ideas-cost", id: "feeds-link", title: "The requests left at ScrapeCreators, which reads these feeds", text: sums })
          : null,
        el("button", { type: "button", class: "btn ideas-add", id: "feeds-add", "aria-haspopup": "menu", "aria-label": "Add a feed", title: `A new feed from ${netName(net)}`, onclick: (event) => feedColumns.addMenu(event.currentTarget, net) }, icon("plus", 12)),
      ),
      // With two feeds or more: a key for each, and the one in front is pressed.
      ideas.length > 1
        ? el(
            "div",
            { class: "ideas-feeds", role: "group", "aria-label": `Feeds from ${netName(net)}` },
            ideas.map((column) => el("button", { type: "button", class: "btn ideas-feed", "data-feed-pick": column.id, "aria-pressed": String(!adding && column.id === shown?.id), title: KINDS[column.kind].name, onclick: () => pick(column.id) }, el("span", { text: column.title }))),
          )
        : null,
      // Until the feeds are read from this Mac there is nothing to say about them: "no feed yet" would be a guess.
      adding || (shown ? feedNode(shown) : feedColumns.loaded() ? el("p", { class: "deck-none ideas-none" },
        el("button", {type:"button",class:"link-btn","aria-haspopup":"menu",onclick:(event)=>feedColumns.addMenu(event.currentTarget,net)}, `Add a feed from ${netName(net)}`),
        " to find ideas for your next post.") : null),
      feedColumns.topics(net),
    );
  }

  /** The one step for the key, as a card on top of To post: until a key is in, and when it was not accepted. */
  function setupNode() {
    if (!about.loaded || about.state === "ready") return null;
    if (previewSettings) return el("div",{class:"make-setup post-setup",id:"post-setup"},
      el("b",{text:"Sandbox accounts"}),
      el("p",{text:"Manage example connections in Settings. Open Socials from the sidebar to review an approved revision."}),
      el("button",{class:"btn",onclick:previewSettings,text:"Connections"}));
    const refused = about.state === "refused";
    const content = el(
      "div",
      { class: "make-setup post-setup", id: "post-setup" },
      el("b", { text: refused ? "This key was not accepted" : "Connect your social accounts" }),
      el("p", {
        text: refused
          ? "Check your posting service key and paste it here again."
          : "Draft anytime. To publish, add your posting service key and connect an account. The key stays in this Mac’s Keychain.",
      }),
      el(
        "form",
        { class: "setup-line", autocomplete: "off", onsubmit: (event) => void saveKey(event) },
        el("input", { id: "post-key", class: "setup-field", type: "password", placeholder: "Your posting key", "aria-label": "Your posting key", autocomplete: "off", spellcheck: "false", required: "", value: setup.typed, "data-focus": "zernio-key", oninput: (event) => (setup.typed = event.currentTarget.value) }),
        el("button", { type: "submit", class: "btn btn-you", disabled: setup.saving ? "" : null }, setup.saving ? "Checking" : "Save"),
      ),
      setup.wrong ? el("p", { class: "setup-wrong", role: "alert", text: setup.wrong }) : null,
      el("small", { class: "setup-note" }, el("a", { class: "link-btn", href: POSTING_KEYS, target: "_blank", rel: "noopener" }, "Get a key"), ". Check account limits and X posting fees before connecting.", guide ? [" ", el("button", { type: "button", class: "link-btn setup-how", text: "What do I need?", onclick: () => guide() })] : null),
    );
    return !activeProject || refused || setup.wrong ? content :
      setupDisclosure("posting","Connect to publish",content);
  }

  /** A network that has no account yet (or one that lost its way in): Connect, on the network's own page. */
  function connectNode(net, account = null) {
    const name = NETWORKS[net].name;
    return el(
      "div",
      { class: "make-setup post-setup post-connect-card" },
      el("b", { text: account ? `${name} needs connecting again` : `Connect ${name}` }),
      el("p", { text: account ? `Reconnect ${handleOf(account)} in your browser. Published posts stay on ${name}.` : `Approve access in your browser, then return here to post on ${name}.` }),
      net === "x" && !account ? el("small", { class: "setup-note", text: "X charges for each post, so the posting service asks for a card before it connects X." }) : null,
      el("button", { type: "button", class: "btn btn-you", id: account ? null : "post-connect", onclick: () => void connectTo(net) }, account ? "Connect again" : `Connect ${name}`),
    );
  }

  /** To post: your drafts, with New post, then what is scheduled. On top: the one step that is still missing. */
  function postNode(net, drafts, scheduled) {
    const name = netName(net);
    if (!NETWORKS[net]) return el("section", { class: "deck-col is-yours", "data-part": "post", "aria-label": "To post" }, el("h2", { class: "deck-head" }, "To post"), el("div", { class: "deck-list" }, el("p", { class: "deck-none", text: `Nothing is posted to ${name} from here yet. Its feeds are ideas for your other networks.` })));
    const accounts = accountsOn(net);
    const asked = writers.cards(net);
    const elsewhere = [...about.posts.values()].filter(post=>post.where==="draft" && belongs(post,net) && !visibleProject(post));
    return el(
      "section",
      { class: "deck-col is-yours", "data-part": "post", "aria-label": "To post" },
      el("h2", { class: "deck-head" }, "Drafts", countNode(drafts.length), el("button", { type: "button", class: "btn btn-you post-new", id: "post-new", title: `Write a post for ${name}`, onclick: () => void newPost() }, icon("plus", 12), "New post")),
      el(
        "div",
        { class: "deck-list" },
        setupNode(),
        about.state === "ready" && !accounts.length ? connectNode(net) : null,
        accounts.filter((account) => account.again).map((account) => connectNode(net, account)),
        el("div", { class: "deck-part", "data-list": "draft" }, writers.note(drafts.some((post) => post.about)), asked, drafts.map(card), !drafts.length && !asked.length ? el("p", { class: "deck-none", text: "Nothing yet. Press New post, or Draft on an idea." }) : null),
        elsewhere.length && !drafts.length ? el("button",{class:"deck-more-drafts",type:"button",
          onclick:()=>void chooseScope("")},icon("folder",13),"View "+plural(elsewhere.length,"other draft")+" in All accounts",icon("right",12)) : null,
        el("h2", { class: "deck-head deck-sub" }, "Scheduled", countNode(scheduled.length)),
        el("div", { class: "deck-part", "data-list": "scheduled" }, scheduled.length ? scheduled.map(card) : el("p", { class: "deck-none", text: "Nothing yet" })),
      ),
    );
  }

  /** Posted: what went out from here, then your own account's posts with their numbers, when a feed reads them. */
  function postedNode(net, posted, own) {
    const cards = posted.map(card);
    const account = selectedAccount(net) || solo(net);
    const handle = account?.handle || "";
    const column = handle ? own.find(one=>String(one.query || "").replace(/^@/,"").toLowerCase() === handle.toLowerCase()) :
      !accountsOn(net).length && own.length===1 ? own[0] : null;
    if (column) return feedColumns.node(column.id, { title: "Delivery", list: "posted", lead: cards });
    const kind = ownKindOf(net);
    return el(
      "section",
      { class: "deck-col", "data-list": "posted", "aria-label": "Delivery" },
      el("h2", { class: "deck-head" }, "Delivery", countNode(posted.length)),
      el(
        "div",
        { class: "deck-list" },
        cards,
        cards.length ? null : el("p", { class: "deck-none", text: "Track each destination after you send a post." }),
        kind && !account && accountsOn(net).length>1 && el("p",{class:"deck-note",text:"Choose an account in the sidebar to see its public posts."}),
        kind && handle && feedColumns.loaded() ? el("p", { class: "deck-note" }, "See metrics for your public posts. ", el("button", { type: "button", class: "link-btn", id: "posted-own", title: "Each refresh uses one request.", onclick: () => void addOwn(kind, handle) }, `Read @${handle}`)) : null,
      ),
    );
  }

  /** Read your own account's posts into Posted: a feed of its own, unread until you press Refresh. */
  async function addOwn(kind, handle) {
    try {
      await api("/api/feeds-columns", { kind, query: handle });
      await feedColumns.load();
      flash("");
    } catch (err) {
      flash(err.message);
    }
  }

  // The trackpad and both arrow buttons move by a lane. The buttons sit outside
  // the scrolling area, leaving the full width of each card available.
  const boardSelector = ".deck-in:not(.is-desk), .li-board";
  const resizeBoard = new ResizeObserver(() => {
    const board = deck.querySelector(boardSelector);
    if (board) updateSteps(board);
  });
  resizeBoard.observe(deck);

  function updateSteps(board) {
    // A scroll event may still be queued when a network change replaces the board.
    if (!board.isConnected) return;
    const [back, next] = board.parentElement.querySelectorAll(".board-step");
    if (!back || !next) return;
    const end = board.scrollWidth - board.clientWidth;
    back.hidden = next.hidden = end <= 1;
    back.setAttribute("aria-disabled", String(board.scrollLeft <= 1));
    next.setAttribute("aria-disabled", String(board.scrollLeft >= end - 1));
  }

  function boardSteps(board) {
    if (!board || board.childElementCount < 2 || box.open) return;
    const step = (dir, label) => el("button", {
      type: "button", class: "board-step", "data-step": dir, "aria-label": label, title: label,
      onclick(event) {
        if (event.currentTarget.getAttribute("aria-disabled") === "true") return;
        const [first, second] = board.children;
        const distance = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
        board.scrollBy({ left: dir === "left" ? -distance : distance,
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      },
    }, icon(dir, 14));
    board.after(step("left", "Previous column"), step("right", "Next column"));
    board.addEventListener("scroll", () => updateSteps(board), { passive: true });
    updateSteps(board);
  }

  function renderDeck() {
    if (!about.loaded) return void fill(deck);
    const net = front();
    const mine = [...about.posts.values()].filter(post=>visibleProject(post) && matchesAccount(post,net) && belongs(post,net));
    const order = {
      draft: (a, b) => (a.updatedAt < b.updatedAt ? 1 : -1),
      scheduled: (a, b) => (a.when > b.when ? 1 : -1), // what goes out next comes first
      posted: (a, b) => (a.sentAt < b.sentAt ? 1 : -1),
    };
    const of = (where) => mine.filter((post) => post.where === where).sort(order[where]);
    const feeds = feedColumns.list(net);
    const own = feeds.filter((column) => KINDS[column.kind]?.needs === "handle");
    const ideas = feeds.filter((column) => !own.includes(column));
    // Drawing again must not move anything: where the board and each column stand is put back, and so is the
    // field that was being typed in. (Another network in front is another board: it starts at its top.)
    const nameOfColumn = (column) => column.dataset.feed || column.dataset.list || column.dataset.part || "";
    const same = drawn.net === net;
    const stood = { left: deck.querySelector(boardSelector)?.scrollLeft || 0, top: deck.querySelector(".deck-in")?.scrollTop || 0, tops: new Map([...deck.querySelectorAll(".deck-col")].map((column) => [nameOfColumn(column), column.querySelector(".deck-list")?.scrollTop || 0])) };
    const typing = deck.contains(document.activeElement) && document.activeElement.dataset.focus ? { name: document.activeElement.dataset.focus, from: document.activeElement.selectionStart, to: document.activeElement.selectionEnd } : null;
    // LinkedIn: Today, or its board. Your numbers are read once it is in sight. While the editor is open the drafts
    // stand beside it, as on every network.
    if (net === "linkedin" && !box.open && (accountsOn(net).length <= 1 || selectedAccount(net))) {
      const chosen=selectedAccount(net) || solo(net);
      void linkedin.load(false, chosen?.id || "");
      const drafts = of("draft");
      const scheduled = of("scheduled");
      const mine = chosen ? [chosen] : [];
      if (linkedin.view() === "board") fill(deck, el("div", { class: "deck-in is-desk is-board" }, linkedin.boardNode({ write: postNode(net, drafts, scheduled), sent: of("posted").map(card) })));
      else {
        // The one step that is missing (your key, Connect LinkedIn) stands in place of the routine.
        const again = mine.find((account) => account.again);
        const setup = setupNode() || (about.state === "ready" && !mine.length ? connectNode(net) : again ? connectNode(net, again) : null);
        // Only a confirmed publication to this account counts, including a finished
        // target of a post whose other networks are still waiting.
        const day = new Date().toDateString();
        const posted = chosen && [...of("posted"), ...scheduled].some(post =>
          post.targets.some(t => t.account === chosen.id && t.network === "linkedin" && t.state === "published") &&
          new Date(post.when || post.sentAt).toDateString() === day);
        fill(deck, el("div", { class: "deck-in is-desk is-today" }, linkedin.todayNode({ drafts, next: scheduled[0] || null, name: mine[0]?.name || "", setup, posted })));
        linkedin.fitted(deck);
      }
    } else fill(deck, el("div", { class: "deck-in" }, ideasNode(net, ideas), postNode(net, of("draft"), of("scheduled")), NETWORKS[net] ? postedNode(net, of("posted"), own) : null));
    drawn.net = net;
    const field = typing ? deck.querySelector(`[data-focus="${typing.name}"]`) : null;
    if (field) {
      field.focus({ preventScroll: true });
      if (field.type !== "password" && typing.from !== null) field.setSelectionRange(typing.from, typing.to);
    }
    const board = deck.querySelector(boardSelector);
    if (same && board) board.scrollLeft = stood.left;
    boardSteps(board);
    if (!same) return;
    // Last of all, where everything stood.
    // LinkedIn's Today runs up and down as a whole.
    deck.querySelector(".deck-in").scrollTop = stood.top;
    for (const column of deck.querySelectorAll(".deck-col")) {
      const top = stood.tops.get(nameOfColumn(column));
      if (top && column.querySelector(".deck-list")) column.querySelector(".deck-list").scrollTop = top;
    }
  }

  /** Ask the server to change a post (take it back, remove it), and say what it answers. */
  async function change(address, body = {}) {
    try {
      const said = await api(address, body);
      if (said?.id) about.posts.set(said.id, said);
      flash("");
    } catch (err) {
      flash(err.message);
    }
    renderTop();
    renderDeck();
  }

  // ---------------------------------------------------------------- the editor
  function clearBox() {
    clearTimeout(keepTimer);
    box.fromStudio = false;
    box.closedElsewhere = false;
    shelf.request = null;
    stopTrack();
    tracks.open = false;
    Object.assign(box, { editing: "", version:undefined, to: new Set(), media: [], tiktok: { ...TIKTOK }, step: "", agreed: false, dirty: false, when: "", plan: null, planKept: null, planKey: box.planKey + 1, planOpen: false, at: 0, project: "", extra: new Set() });
    shelf.pick = null;
    Object.assign(creator, { key: "", info: null }); // TikTok is asked again the next time its post screen shows
    input.value = "";
    nameInput.value = "";
    grow();
  }

  /**
   * How a TikTok goes out, before you picked it for this draft: the way you took last (from here, or finished in
   * the TikTok app). A way you picked for a draft stays that draft's own.
   */
  const routeOf = (kept = {}) => (kept.routed === true ? kept.inbox === true : prefs.socials.inbox === undefined ? kept.inbox === true : prefs.socials.inbox === true);

  /** Keep what is in the editor as a draft, when something in it changed. False: it could not be kept, and stays. */
  async function settle() {
    if (!box.open || !box.dirty || !anything()) return true;
    try {
      await keep();
      flash("Kept in Drafts.", true);
      return true;
    } catch (err) {
      flash(`Not kept. ${err.message}`);
      return false;
    }
  }

  /** Close the editor. What is in it is kept as a draft first: nothing typed is lost. */
  async function closeBox() {
    if (box.busy || !box.open) return !box.busy;
    if (!(await settle())) return false;
    clearBox();
    Object.assign(box, { open: false });
    shelf.open = false;
    render();
    return true;
  }

  /** Open the editor for a new post on the network in front. */
  async function newPost() {
    if (box.open && !(await settle())) return;
    const net = front();
    clearBox();
    const account = selectedAccount(net) || solo(net);
    Object.assign(box, { open: true, net, project:current()?.id || "", to: new Set(account?[account.id]:[]), tiktok: { ...TIKTOK, inbox: routeOf() } });
    shelf.project = box.project;
    shelf.open = false;
    flash("");
    render();
    input.focus();
  }

  /** Put a draft into the editor, to change it, to schedule it or to post it. */
  async function edit(post) {
    if (box.open && box.editing === post.id) return void input.focus();
    if (box.open && !(await settle())) return;
    const net = front();
    const to = new Set(post.to);
    // Never replace an unavailable saved recipient with a different one.
    if (!post.studioReview && !to.size && solo(net)) to.add(solo(net).id);
    clearBox();
    Object.assign(box, { open: true, net, editing: post.id, version:post.version, fromStudio:Boolean(post.studioReview), to, media: post.media.map((item) => ({ ...item })), tiktok: { ...TIKTOK, ...post.options?.tiktok, inbox: routeOf(post.options?.tiktok) }, plan: post.plan ? structuredClone(post.plan) : null, project: post.project || "" });
    shelf.open = false;
    shelf.project = box.project;
    input.value = post.text;
    nameInput.value = box.tiktok.title || "";
    grow();
    flash("");
    render();
    input.focus();
  }

  /** Take something a feed shows into the editor, to write about it yourself: its address goes under your words. */
  async function writeAbout(item) {
    if (!box.open) await newPost();
    if (!box.open) return;
    const words = input.value.trimEnd();
    input.value = `${words}\n\n${item.url}`;
    touched();
    grow();
    flash("");
    renderBox();
    input.focus();
    input.setSelectionRange(words.length, words.length);
  }

  // ---------------------------------------------------------------- the plan of a TikTok
  // A TikTok is the video or the slides, not the caption: its draft can carry a plan (web/socials-rules.js). This
  // part of the editor is drawn again only when the plan's shape changes (another draft, another kind, a line more
  // or less). What you type goes into box.plan as you type, and nothing is drawn over your cursor.
  const KIND_HINTS = { talk: "You talk to the camera, and film it yourself", voice: "A voice over pictures or clips", slides: "A carousel in your own template" };
  const SLOT_WORDS = { talk: "Your clip goes here", voice: "The video goes here", slides: "The pictures go here" };
  const emptyLine = () => ({ time: "", say: "", show: "" });

  function planChanged() {
    touched();
    renderBox();
  }

  /** A field of the plan is as high as its words: no line of it is hidden. */
  function fit(field) {
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }
  const fitPlan = () => {
    for (const field of $("#post-plan").querySelectorAll("textarea")) fit(field);
  };

  /** Pick what kind of TikTok it is. The kind that is on, pressed once more, takes the plan off the draft. */
  function pickKind(kind) {
    if (box.plan?.kind === kind) {
      box.planKept = box.plan; // it is back when a kind is pressed again, while the editor stays open
      box.plan = null;
    } else {
      const plan = { ...(box.plan || box.planKept || { hook: "", script: [], slides: [], sound: "" }), kind };
      // Slides start as three in your template: the cover, a point, the outro. (Lines of words from before stay lines.)
      if (kind === "slides" && !plan.slides.length) {
        plan.slides = [{ kind: "cover" }, { kind: "point" }, { kind: "outro" }];
        box.at = 0;
        box.project ||= studioProject()?.id || projects()[0]?.id || "";
      }
      if (kind !== "slides" && !plan.script.length) plan.script = [emptyLine(), emptyLine(), emptyLine()];
      box.plan = plan;
    }
    box.planKey++;
    planChanged();
    $("#plan-hook")?.focus();
  }

  /** A line more or less: the lines are drawn again, with their numbers. */
  function planLines(change) {
    change(box.plan);
    box.planKey++;
    planChanged();
  }

  function planNodes() {
    const plan = box.plan;
    const kinds = el(
      "div",
      { class: "edit-row" },
      el("span", { class: "edit-label", text: "Kind" }),
      el(
        "div",
        { class: "edit-keys", role: "group", "aria-label": "What kind of TikTok it is" },
        Object.entries(PLAN_KINDS).map(([id, kind]) => el("button", { type: "button", class: "btn make-pill plan-kind", "aria-pressed": String(plan?.kind === id), title: KIND_HINTS[id], onclick: () => pickKind(id) }, kind.name)),
      ),
    );
    if (!plan) return [kinds];
    // A field of the plan is one line that wraps and grows with what is in it, so a long line is read whole.
    // Return makes no new line in it: a line of the plan is one line.
    const field = (attrs, value, set) =>
      el(
        "textarea",
        {
          class: "edit-line",
          rows: "1",
          autocomplete: "off",
          ...attrs,
          oninput: (event) => {
            fit(event.currentTarget);
            set(event.currentTarget.value.replace(/\s*\n\s*/g, " "));
            planChanged();
          },
          onkeydown: (event) => {
            if (event.key === "Enter" && !event.isComposing && !event.metaKey && !event.ctrlKey) event.preventDefault();
          },
        },
        value,
      );
    const drop = (label, run) => el("button", { type: "button", class: "icon-btn plan-drop", "aria-label": label, title: label, onclick: run }, icon("x", 10));
    const add = (label, full, run) => el("button", { type: "button", class: "btn post-act plan-add", id: "plan-add", disabled: full ? "" : null, title: full ? "That is as many as a plan holds" : null, onclick: run }, icon("plus", 12), label);
    const lines =
      madeOf(plan)
        ? [el("p", { class: "edit-note", text: "The slides are in the strip under the preview: press one to change its words." })]
        : plan.kind === "slides"
        ? [
            el("span", { class: "edit-label", text: "Slides: one line each, in order" }),
            el(
              "div",
              { class: "plan-list", id: "plan-slides" },
              plan.slides.map((words, at) =>
                el(
                  "div",
                  { class: "plan-slide" },
                  el("i", { text: String(at + 1) }),
                  field({ "aria-label": `Slide ${at + 1}`, maxlength: String(PLAN_MOST.slide), placeholder: "What this slide says" }, words, (typed) => (plan.slides[at] = typed)),
                  drop(`Take slide ${at + 1} off`, () => planLines((it) => it.slides.splice(at, 1))),
                ),
              ),
            ),
            add("Add a slide", plan.slides.length >= PLAN_MOST.slides, () => planLines((it) => it.slides.push(""))),
          ]
        : [
            el("span", { class: "edit-label", text: "Script" }),
            el(
              "div",
              { class: "plan-list", id: "plan-script" },
              el("div", { class: "plan-beat plan-heads" }, el("span", { text: "Time" }), el("span", { text: plan.kind === "talk" ? "You say" : "The voice says" }), el("span", { text: "On screen" }), el("span")),
              plan.script.map((line, at) =>
                el(
                  "div",
                  { class: "plan-beat" },
                  field({ "aria-label": `Line ${at + 1}: when`, maxlength: String(PLAN_MOST.time), placeholder: "0-2 s" }, line.time, (typed) => (line.time = typed)),
                  field({ "aria-label": `Line ${at + 1}: what is said`, maxlength: String(PLAN_MOST.say) }, line.say, (typed) => (line.say = typed)),
                  field({ "aria-label": `Line ${at + 1}: what is on screen`, maxlength: String(PLAN_MOST.show) }, line.show, (typed) => (line.show = typed)),
                  drop(`Take line ${at + 1} off`, () => planLines((it) => it.script.splice(at, 1))),
                ),
              ),
            ),
            add("Add a line", plan.script.length >= PLAN_MOST.script, () => planLines((it) => it.script.push(emptyLine()))),
          ];
    return [
      kinds,
      el("label", { class: "edit-label", for: "plan-hook", text: "Hook: the first two seconds" }),
      field({ id: "plan-hook", maxlength: String(PLAN_MOST.hook), placeholder: "What is said or shown first" }, plan.hook, (words) => (plan.hook = words)),
      ...lines,
      el("label", { class: "edit-label", for: "plan-sound", text: "Sound idea" }),
      field({ id: "plan-sound", maxlength: String(PLAN_MOST.sound), placeholder: "A sound you have in mind, or the trend's own" }, plan.sound, (words) => (plan.sound = words)),
    ];
  }

  function grow() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, window.innerHeight * 0.4)}px`;
  }

  function toggle(account) {
    const own = accountsOn(box.net).filter((one) => box.to.has(one.id));
    // The post is this network's: its account stays on (with two accounts there, one of them).
    if (box.to.has(account.id) && account.network === box.net && own.length === 1) return;
    if (box.to.has(account.id)) box.to.delete(account.id);
    else box.to.add(account.id);
    touched();
    renderBox();
  }

  function attach(item) {
    if (box.media.some((one) => one.project === item.project && one.file === item.file)) box.media = box.media.filter((one) => !(one.project === item.project && one.file === item.file));
    else {
      if (box.media.length >= 35) return flash("A post takes up to 35 pictures.");
      box.media.push({ project: item.project, file: item.file, name: item.name, kind: item.kind });
      if (item.made) box.tiktok.ai = true; // made in the Studio: TikTok is told so, unless you switch it off
    }
    box.at = Math.min(box.at, Math.max(0, box.media.length - 1));
    touched();
    flash("");
    renderBox();
  }

  /** Show one of the post's pictures in the preview. */
  function showAt(at) {
    const count = madeNow() ? box.plan.slides.length : box.media.length;
    const to = Math.min(Math.max(0, at), Math.max(0, count - 1));
    if (madeNow() && to !== box.at) box.extra = new Set();
    box.at = to;
    renderBox();
  }

  /** One of the post's pictures, large: in the page's big view, with where it stands and its neighbours a press away. */
  function lookLarge(at) {
    const item = box.media[at];
    if (!item || item.kind === "video") return;
    const step = (to, name, words) =>
      el("button", { type: "button", class: `btn ${name}`, disabled: to < 0 || to >= box.media.length ? "" : null, onclick: () => {
        // The big view is emptied when it closes: the neighbour is shown once that is done.
        const viewer = $("#viewer");
        viewer.addEventListener("close", () => lookLarge(to), { once: true });
        viewer.close();
      } }, words);
    showBig({ project: item.project, file: item.file, name: item.name, src: srcOf(item) }, box.media.length > 1 ? [el("span", { class: "viewer-at", text: `${at + 1} of ${box.media.length}` }), step(at - 1, "viewer-earlier", "Earlier"), step(at + 1, "viewer-later", "Later")] : []);
    if (box.at !== at) showAt(at);
  }

  /**
   * Ask the server what TikTok says this account may do, for the kind of post in the editor. Asked once per
   * account and kind while the editor is open. When it cannot be asked the editor goes by its own rules.
   */
  function askCreator(account, kind) {
    const key = `${account.id} ${kind}`;
    if (creator.key === key) return;
    Object.assign(creator, { key, info: null });
    api(`/api/socials-creator?account=${encodeURIComponent(account.id)}&kind=${kind}`)
      .then((info) => {
        if (creator.key !== key) return;
        creator.info = info;
        // What is switched off in the TikTok app cannot be switched on from here.
        for (const flagName of ["comment", "duet", "stitch"]) if (info[flagName] === false) box.tiktok[flagName] = false;
        if (box.open) renderBox();
      })
      .catch(() => {});
  }

  /**
   * Move a picture one place earlier or later: the order of the strip is the order of the post, and the first one
   * is its cover. The lines of a slides plan move along while both of them are written.
   */
  function move(at, by) {
    const to = at + by;
    if (madeNow()) {
      const slides = box.plan.slides;
      if (to < 0 || to >= slides.length) return;
      [slides[at], slides[to]] = [slides[to], slides[at]];
      box.at = to;
      touched();
      return renderBox();
    }
    if (to < 0 || to >= box.media.length) return;
    [box.media[at], box.media[to]] = [box.media[to], box.media[at]];
    const lines = box.net === "tiktok" && box.plan?.kind === "slides" ? box.plan.slides : null;
    if (lines && at < lines.length && to < lines.length) {
      [lines[at], lines[to]] = [lines[to], lines[at]];
      box.planKey++;
    }
    touched();
    renderBox();
  }

  // ---------------------------------------------------------------- TikTok's trending tracks
  let trackSound = null;
  function stopTrack() {
    trackSound?.pause();
    trackSound = null;
    tracks.playing = "";
  }

  /** Hear a track's preview, or stop it. One at a time. */
  function playTrack(track) {
    const was = tracks.playing;
    stopTrack();
    if (was !== track.id) {
      const sound = new Audio(track.preview);
      trackSound = sound;
      tracks.playing = track.id;
      const over = (words) => () => {
        if (trackSound !== sound) return;
        stopTrack();
        if (words) flash(words, true);
        renderBox();
      };
      sound.addEventListener("ended", over(""));
      void sound.play().catch(over("That preview could not be played."));
    }
    renderBox();
  }

  /** Open the list of TikTok's trending tracks for a country (read through your TikTok account), or close it. */
  async function openTracks(on, country = tracks.country) {
    stopTrack();
    tracks.open = on;
    if (!on) return void renderBox();
    shelf.open = false;
    const account = picked().find((one) => one.network === "tiktok");
    Object.assign(tracks, { country, loading: true, error: "", items: [] });
    renderBox();
    try {
      tracks.items = (await api(`/api/socials-music?account=${encodeURIComponent(account?.id || "")}&country=${encodeURIComponent(country)}`)).tracks;
    } catch (err) {
      tracks.error = err.message;
    }
    tracks.loading = false;
    if (prefs.socials.music !== country) {
      prefs.socials.music = country;
      savePrefs();
    }
    renderBox();
  }

  function useTrack(track) {
    Object.assign(box.tiktok, { sound: "track", track: { id: track.id, name: track.name, artist: track.artist } });
    touched();
    void openTracks(false);
  }

  function tracksNode() {
    const place = PLACES.find((one) => one.region === tracks.country);
    return el(
      "div",
      { class: "post-shelf post-tracks", id: "post-tracks" },
      el(
        "div",
        { class: "post-shelf-head" },
        el("b", { text: "Trending on TikTok" }),
        el(
          "button",
          {
            type: "button",
            class: "btn make-pill tracks-country",
            title: "Another country's tracks",
            onclick: (event) => openMenu(event.currentTarget, [{ title: "Trending in" }, ...PLACES.filter((one) => one.region).map((one) => ({ label: one.name, on: one.region === tracks.country, run: () => void openTracks(true, one.region) }))]),
          },
          place?.name || tracks.country,
          icon("down", 10),
        ),
        el("button", { type: "button", class: "icon-btn post-shelf-close", "aria-label": "Close", title: "Close", onclick: () => void openTracks(false) }, icon("x", 12)),
      ),
      tracks.loading
        ? el("p", { class: "post-shelf-none", text: "Looking" })
        : tracks.error
          ? el("p", { class: "post-shelf-none tracks-error", text: tracks.error })
          : tracks.items.length
            ? el(
                "div",
                { class: "tracks-list" },
                tracks.items.map((track) =>
                  el(
                    "div",
                    { class: cls("track", box.tiktok.track?.id === track.id && "is-on") },
                    el("span", { class: "track-rank", text: String(track.rank || "") }),
                    el("b", { class: "track-name", text: track.name }),
                    el("span", { class: "track-artist", text: track.artist }),
                    el("span", { class: "track-len", text: track.seconds ? `${track.seconds} s` : "" }),
                    track.preview ? el("button", { type: "button", class: "icon-btn track-play", "aria-label": `Hear ${track.name}, or stop it`, "aria-pressed": String(tracks.playing === track.id), title: "Hear a bit of it", onclick: () => playTrack(track) }, icon(tracks.playing === track.id ? "pause" : "play", 12)) : null,
                    el("button", { type: "button", class: "btn track-use", title: `Add ${track.name} to the post`, onclick: () => useTrack(track) }, "Use"),
                  ),
                ),
              )
            : el("p", { class: "post-shelf-none", text: "TikTok lists no tracks for this country right now." }),
      el("p", { class: "tracks-note", text: "These are the tracks TikTok lets an app add. Any other sound is added in the TikTok app: send the post to your TikTok inbox." }),
    );
  }

  let keeping = Promise.resolve();
  /**
   * Write the editor down as a draft: a new one, or the one it holds. One at a time: a new draft is made once,
   * and from then on the editor holds it.
   */
  function keep() {
    const run = keeping
      .catch(() => {})
      .then(async () => {
        const post = await api(box.editing ? `/api/socials-posts/${box.editing}` : "/api/socials-posts", {...draft(),expectedVersion:box.version});
        about.posts.set(post.id, post);
        if (box.open) {box.editing = post.id;box.version=post.version}
        if (box.open && madeOf(post.plan)) box.media = post.media.map((item) => ({ ...item }));
        drawSoon(post);
        return post;
      });
    keeping = run;
    return run;
  }

  let keepTimer = 0;
  /**
   * Something in the editor changed: it is asked again before it goes out, and a moment after you stop it is kept
   * as a draft by itself, so a reload or a crash loses nothing you typed.
   */
  function touched() {
    Object.assign(box, { step: "", agreed:false, dirty: true });
    clearTimeout(keepTimer);
    keepTimer = setTimeout(async () => {
      if (!box.open || box.busy || !box.dirty || !anything()) return;
      const was = JSON.stringify(draft());
      try {
        await keep();
      } catch {
        return; // why it could not be kept is said when you keep it or post it yourself
      }
      if (!box.open || box.busy) return;
      if (JSON.stringify(draft()) === was) box.dirty = false;
      renderTop();
      renderDeck();
    }, 1500);
  }

  /** The editor has done its work: it goes, and the board is drawn again. */
  function done() {
    clearBox();
    Object.assign(box, { open: false, busy: false });
    shelf.open = false;
    flash("");
    render();
  }

  async function saveDraft() {
    if (box.busy) return;
    if (box.closedElsewhere) {
      box.editing="";
      box.version=undefined;
      box.closedElsewhere=false;
      box.to.clear();
    }
    box.busy = true;
    renderBox();
    try {
      await keep();
      return void done();
    } catch (err) {
      flash(`Not saved. ${err.message}`);
    }
    box.busy = false;
    render();
  }

  /** Post what is in the editor: now, or at `when`. It is written down first, so nothing typed is lost if it fails. */
  async function send(when = "") {
    if (box.busy || box.closedElsewhere || !box.step) return;
    const approved = box.step;
    box.busy = true;
    renderBox();
    try {
      const post = await keep();
      box.dirty = false;
      if (madeOf(post.plan)) {
        const open = post.plan.slides.findIndex((slide) => !drawable(slide, lookNow()));
        if (open >= 0) throw new Error(`Slide ${open + 1} needs your outro picture: press it, and pick one.`);
        flash("Drawing the slides in your template.");
        await slidesDrawn(post.id);
        flash("");
      }
      if (box.step!==approved || box.closedElsewhere || box.editing!==post.id)
        throw new Error("This draft changed. Review it again before publishing.");
      const sent = await api(`/api/socials-posts/${post.id}/send`, { ...(when ? { when } : {}), agreed: box.agreed, expectedVersion:post.version });
      about.posts.set(sent.id, sent);
      return void done();
    } catch (err) {
      box.step = "";
      flash(err.message);
    }
    box.busy = false;
    render();
    input.focus();
  }

  // ---------------------------------------------------------------- the slide maker
  // A TikTok carousel made in your own template (web/slide-rules.js says what a slide is, web/slides.js draws one).
  // The strip under the preview holds its slides. A press on one shows it live in the preview, and its words beside
  // it; each slide is drawn here, in the page, and handed to the server as a JPEG once the draft is kept.

  /** The slide the editor shows: the one pressed in the strip. */
  const slideNow = () => (madeNow() ? box.plan.slides[Math.min(box.at, box.plan.slides.length - 1)] || null : null);
  /** Where the page reads a picture of a slide. */
  const slideSrc = (picture) => srcOf({ project: picture.project || box.project, file: picture.file });

  /** Show slide `at` again, live: small in the strip, and in the preview when it is the one in sight. */
  function redrawSlide(at, { mini = true, live = true } = {}) {
    const slide = box.plan?.slides?.[at];
    if (!slide) return;
    const look = lookNow();
    const small = mini && $(`#post-media .slide-mini[data-at="${at}"]`);
    if (small) void showSlide(small, slide, { look, src: slideSrc });
    const large = live && at === box.at && $("#post-slide-live");
    if (large)
      void showSlide(large, slide, { look, src: slideSrc }).then((said) => {
        const note = $("#post-slide-over");
        if (said && note) note.hidden = !said.over;
      });
  }

  let typedTimer = 0;
  /** A part of the slide in sight changed as you typed: it is kept, and shown again a moment later. */
  function slideTyped(part, value) {
    const slide = slideNow();
    if (!slide) return;
    slide[part] = value;
    touched();
    clearTimeout(typedTimer);
    typedTimer = setTimeout(() => redrawSlide(box.at), 120);
  }

  /** Another kind for the slide in sight. Its words stay with it, in case it goes back. */
  function slideKind(kind) {
    const slide = slideNow();
    if (!slide || slide.kind === kind) return;
    slide.kind = kind;
    if (kind !== "point" && slide.pictures?.length > 1) slide.pictures = slide.pictures.slice(0, 1);
    touched();
    renderBox();
  }

  /** One slide more: a point, right after the one in sight. */
  function addSlide() {
    if (!madeNow() || box.plan.slides.length >= PLAN_MOST.slides) return;
    const at = Math.min(box.at + 1, box.plan.slides.length);
    box.plan.slides.splice(at, 0, { kind: "point" });
    Object.assign(box, { at, extra: new Set() });
    touched();
    renderBox();
    $("#slide-title")?.focus();
  }

  /** A slide off the carousel. The last one stays: a carousel has a slide. */
  function dropSlide(at) {
    if (!madeNow() || box.plan.slides.length <= 1) return;
    box.plan.slides.splice(at, 1);
    box.at = Math.max(0, Math.min(box.at > at ? box.at - 1 : box.at, box.plan.slides.length - 1));
    touched();
    renderBox();
  }

  /** A picture for the slide in sight, from the shelf: its photo (a cover), one more picture (a point), or its picture (the outro). */
  // The shelf opens on the project it showed last, or else on the draft's own (an agent's draft keeps its pictures there).
  const pickFor = (role) => void openShelf(true, shelf.project || box.project, { at: box.at, role });
  function pickPicture(thing) {
    const slide = box.plan?.slides?.[shelf.pick?.at];
    if (!slide) return;
    const one = { project: thing.project, file: thing.file };
    slide.pictures = shelf.pick.role === "point" ? [...(slide.pictures || []), one].slice(0, SLIDE_MOST.pictures) : [one];
    if (thing.made) box.tiktok.ai = true; // made in the Studio: TikTok is told so, unless you switch it off
    Object.assign(shelf, { pick: null, open: false });
    touched();
    renderBox();
  }
  function dropPicture(at) {
    const slide = slideNow();
    if (!slide?.pictures) return;
    slide.pictures.splice(at, 1);
    if (!slide.pictures.length) delete slide.pictures;
    touched();
    renderBox();
  }

  /** The slide in sight, large: drawn as it is now, in the page's big view. */
  async function slideLarge() {
    const slide = slideNow();
    if (!slide) return;
    const made = await drawSlide(slide, { look: lookNow(), src: slideSrc }).catch(() => null);
    if (!made) return flash(drawable(slide, lookNow()) ? "That slide could not be drawn." : "Pick your outro picture first.");
    showBig({ name: `Slide ${box.at + 1}`, src: URL.createObjectURL(made.blob) });
  }

  /** The words of the slide in sight, by its kind: drawn again only when its shape changes, never while you type. */
  function slideNodes() {
    const slide = slideNow();
    if (!slide) return null;
    const count = box.plan.slides.length;
    // A part of the slide to write in. One that may have lines of its own takes Return as a new line.
    const part = (id, label, name, { lines = false, mono = false, most = 200, hint = "" } = {}) => [
      el("label", { class: "edit-label", for: id, text: label }),
      el(
        "textarea",
        {
          id,
          class: cls("edit-line", mono && "is-mono"),
          rows: "1",
          maxlength: String(most),
          autocomplete: "off",
          spellcheck: mono ? "false" : null,
          placeholder: hint,
          oninput: (event) => {
            fit(event.currentTarget);
            slideTyped(name, lines ? event.currentTarget.value : event.currentTarget.value.replace(/\s*\n\s*/g, " "));
          },
          onkeydown: (event) => {
            if (!lines && event.key === "Enter" && !event.isComposing && !event.metaKey && !event.ctrlKey) event.preventDefault();
          },
        },
        slide[name] || "",
      ),
    ];
    const thumb = (picture) => el("span", { class: "post-thumb slide-thumb" }, el("img", { src: thumbnailURL(slideSrc(picture), picture), alt: "", loading: "lazy", decoding: "async" }));
    const pickKey = (role, words, id) => el("button", { type: "button", class: "btn post-act", id, onclick: () => pickFor(role) }, icon("plus", 12), words);
    const head = el(
      "div",
      { class: "slide-head" },
      el("b", { text: `Slide ${box.at + 1} of ${count}` }),
      el("div", { class: "edit-keys", role: "group", "aria-label": "What kind of slide it is" }, Object.entries(SLIDE_KINDS).map(([id, kind]) => el("button", { type: "button", class: "btn make-pill slide-kind", "aria-pressed": String(slide.kind === id), title: kind.hint, onclick: () => slideKind(id) }, kind.name))),
    );
    const parts = [];
    if (slide.kind === "cover") {
      const photo = slide.pictures?.[0];
      parts.push(
        el("span", { class: "edit-label", text: "Your photo" }),
        el("div", { class: "slide-pics" }, photo ? thumb(photo) : null, pickKey("cover", photo ? "Another photo" : "Pick your photo", "slide-photo")),
        ...part("slide-top", "Small line on top", "top", { most: SLIDE_MOST.top, hint: "best AI image" }),
        ...part("slide-title", "Big line", "title", { most: SLIDE_MOST.title, hint: "GENERATORS" }),
        ...part("slide-words", "Small line under it", "words", { most: SLIDE_MOST.top, hint: "in 2026" }),
      );
    } else if (slide.kind === "outro") {
      const own = slide.pictures?.[0] || lookNow().outro;
      parts.push(
        el("span", { class: "edit-label", text: "Your outro picture" }),
        el("div", { class: "slide-pics" }, own?.file ? thumb(own) : null, pickKey("outro", own?.file ? "Another picture" : "Pick your outro picture", "slide-outro")),
        el("p", { class: "edit-note", text: own?.file ? "The outro picture you pick is kept for your next carousels." : "Pick it once: it is kept for your next carousels." }),
      );
    } else {
      const opened = (name) => Boolean(slide[name]) || box.extra.has(name);
      parts.push(...part("slide-title", "Title on the slide", "title", { lines: true, most: SLIDE_MOST.title, hint: "2 to 5 words" }), ...part("slide-words", "Words", "words", { lines: true, most: SLIDE_MOST.words, hint: "Put ** around words to make them bold" }));
      if (opened("prompt")) parts.push(...part("slide-prompt", "Prompt box", "prompt", { lines: true, mono: true, most: SLIDE_MOST.prompt, hint: "Camera: slow push-in, 35mm lens." }));
      const pics = slide.pictures || [];
      parts.push(
        el("span", { class: "edit-label", text: "Pictures", title: "One shows large, two side by side, four in a grid. A label of one letter stands on its picture." }),
        el(
          "div",
          { class: "slide-pics is-rows" },
          pics.map((picture, at) =>
            el(
              "span",
              { class: "slide-pic" },
              thumb(picture),
              el("button", { type: "button", class: "post-drop", "aria-label": `Take picture ${at + 1} off the slide`, title: "Take it off the slide", onclick: () => dropPicture(at) }, icon("x", 10)),
              el("input", {
                class: "edit-line slide-label",
                type: "text",
                value: picture.label || "",
                maxlength: String(SLIDE_MOST.label),
                placeholder: "Label: made with …, or A",
                autocomplete: "off",
                "aria-label": `Label of picture ${at + 1}`,
                oninput: (event) => {
                  picture.label = event.currentTarget.value;
                  touched();
                  clearTimeout(typedTimer);
                  typedTimer = setTimeout(() => redrawSlide(box.at), 120);
                },
              }),
            ),
          ),
          pics.length < SLIDE_MOST.pictures ? pickKey("point", pics.length ? "Another picture" : "Add a picture", "slide-add-picture") : null,
        ),
      );
      if (opened("after")) parts.push(...part("slide-after", "Words under the pictures", "after", { lines: true, most: SLIDE_MOST.after, hint: "**BEST FOR:** film stills, mood boards." }));
      const more = [opened("prompt") ? null : ["prompt", "Prompt box"], opened("after") ? null : ["after", "Words under the pictures"]].filter(Boolean);
      if (more.length)
        parts.push(
          el(
            "div",
            { class: "edit-keys slide-more" },
            more.map(([name, words]) =>
              el("button", { type: "button", class: "btn post-act", id: `slide-open-${name}`, onclick: () => {
                box.extra.add(name);
                renderBox();
                $(`#slide-${name}`)?.focus();
              } }, icon("plus", 12), words),
            ),
          ),
        );
    }
    parts.push(el("p", { class: "edit-note slide-over", id: "post-slide-over", hidden: "", text: "This slide is too full: shorten its words, or take a picture off." }));
    return [head, ...parts];
  }

  /** The preview of made slides: the slide in sight, live and whole, in TikTok's upright frame. */
  function madePreview(preview) {
    const slides = box.plan.slides;
    const slide = slideNow();
    preview.className = "edit-preview is-tall is-slides";
    const key = JSON.stringify(["made", box.at, slides.length, slide.kind, (slide.pictures || []).map((one) => one.file), lookNow()]);
    if (preview.dataset.key === key) return;
    preview.dataset.key = key;
    const step = (name, to, words, glyph) => el("button", { type: "button", class: `edit-step ${name}`, "aria-label": words, title: words, disabled: to < 0 || to >= slides.length ? "" : null, onclick: () => showAt(to) }, icon(glyph, 12));
    fill(
      preview,
      el("div", { class: "slide-live", id: "post-slide-live" }),
      el("button", { type: "button", class: "edit-look", "aria-label": `Look at slide ${box.at + 1} large`, title: "Look at it large", onclick: () => void slideLarge() }),
      slides.length > 1 ? el("span", { class: "edit-more", text: `${box.at + 1} of ${slides.length}` }) : null,
      slides.length > 1 ? step("edit-prev", box.at - 1, "The slide before", "left") : null,
      slides.length > 1 ? step("edit-next", box.at + 1, "The next slide", "right") : null,
      el("div", { class: "edit-over" }, el("b"), el("strong"), el("span")),
    );
    redrawSlide(box.at, { mini: false });
  }

  /** The strip of made slides: each small and live, the one in sight with a ring; drawn again only when its shape changes. */
  function madeStrip() {
    const strip = $("#post-media");
    const slides = box.plan.slides;
    const key = JSON.stringify([box.at, slides.map((slide) => [slide.kind, (slide.pictures || []).map((one) => one.file)]), lookNow()]);
    if (strip.dataset.key === key) return;
    strip.dataset.key = key;
    fill(
      strip,
      el(
        "div",
        { class: "post-added is-slides" },
        slides.map((slide, at) =>
          el(
            "span",
            { class: "post-thing" },
            el("button", { type: "button", class: "post-show", "aria-label": `Slide ${at + 1}, ${SLIDE_KINDS[slide.kind]?.name || "Point"}: show it`, "aria-pressed": String(at === box.at), title: "Show it, and change its words", onclick: () => showAt(at) }, el("span", { class: "post-thumb slide-mini", "data-at": String(at) })),
            at === 0 ? el("span", { class: "post-cover", text: "Cover" }) : null,
            slides.length > 1 ? el("button", { type: "button", class: "post-drop", "aria-label": `Take slide ${at + 1} off`, title: "Take it off", onclick: () => dropSlide(at) }, icon("x", 10)) : null,
            at > 0 ? el("button", { type: "button", class: "post-move post-earlier", "aria-label": `Move slide ${at + 1} earlier`, title: "Move it earlier", onclick: () => move(at, -1) }, icon("left", 10)) : null,
            at < slides.length - 1 ? el("button", { type: "button", class: "post-move post-later", "aria-label": `Move slide ${at + 1} later`, title: "Move it later", onclick: () => move(at, 1) }, icon("right", 10)) : null,
          ),
        ),
      ),
      el("button", { type: "button", class: "btn post-act", id: "post-add-slide", disabled: slides.length >= PLAN_MOST.slides ? "" : null, title: "A point, right after the slide in sight", onclick: addSlide }, icon("plus", 12), "Add a slide"),
    );
    slides.forEach((_, at) => redrawSlide(at, { live: false }));
  }

  // ---------------------------------------------------------------- drawing the slides
  // Each slide made in your template is drawn here, in the page, one at a time, and handed to the server, which
  // takes it only while it is the slide as it is now. A draft is looked at when it is kept, when the server says it
  // changed (an agent's new slides too), and when Socials is read.
  const drawing = { ids: new Set(), running: false };
  const waitsToBeDrawn = (post) => Boolean(post && post.where === "draft" && post.project && madeOf(post.plan) && post.plan.slides.some((slide) => !slide.drawn?.fresh && drawable(slide, lookNow())));
  function drawSoon(post) {
    if (!waitsToBeDrawn(post)) return;
    drawing.ids.add(post.id);
    void drawAll();
  }
  async function drawAll() {
    if (drawing.running) return;
    drawing.running = true;
    try {
      while (drawing.ids.size) {
        const id = drawing.ids.values().next().value;
        drawing.ids.delete(id);
        for (let at = 0; ; at++) {
          const post = about.posts.get(id);
          if (!waitsToBeDrawn(post) || at >= post.plan.slides.length) break;
          const slide = post.plan.slides[at];
          const look = lookNow();
          if (slide.drawn?.fresh || !drawable(slide, look)) continue;
          const key = slideKey(slide, look);
          const made = await drawSlide(slide, { look, src: srcOf }).catch(() => null);
          if (!made) continue;
          const res = await fetch(`/api/socials-posts/${encodeURIComponent(id)}/drawn`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Slide": String(at), "X-Key": key, ...(made.over ? { "X-Over": "1" } : {}) }, body: made.blob }).catch(() => null);
          if (res?.ok) about.posts.set(id, await res.json());
          // It changed meanwhile: the server tells of the newer draft, and that one is drawn then.
          else if (res?.status !== 409) break;
        }
      }
    } finally {
      drawing.running = false;
    }
  }
  /** Wait until every slide of a draft is drawn as it is now. */
  async function slidesDrawn(id, ms = 45_000) {
    const until = Date.now() + ms;
    drawSoon(about.posts.get(id));
    while (waitsToBeDrawn(about.posts.get(id))) {
      if (Date.now() > until) throw new Error("The slides could not be drawn. Try once more.");
      await new Promise((done) => setTimeout(done, 200));
    }
  }

  function renderBox() {
    view.classList.toggle("is-editing", box.open);
    form.hidden = !box.open;
    form.inert = Boolean(box.busy);
    if (!box.open) return;
    const net = box.net;
    const name = netName(net);
    const ready = about.state === "ready";
    const mine = accountsOn(net);
    const to = picked();
    const as = mine.filter((account) => box.to.has(account.id));
    const problems = inTheWay();
    // What you still pick before it goes out (who can watch a TikTok): the keys wait for it, and it is no fault.
    const picks = toPick();
    const some = anything();
    const names = to.map(labelOf);
    const blocked = box.closedElsewhere ? "This draft was removed or submitted" : !ready ? "Add your posting key first" : !mine.length ? `Connect ${name} first` : !as.length ? `Choose a ${name} account` : problems[0]?.words || picks[0]?.words || "";
    const mediaFirst = MEDIA_FIRST.includes(net);
    const onTikTok = to.some((account) => account.network === "tiktok");
    const video = box.media.some((item) => item.kind === "video");
    form.classList.toggle("is-asking", Boolean(box.step));
    // Where the words are the post (X, LinkedIn) and nothing is added yet, the words take the width.
    form.classList.toggle("is-words-first", !mediaFirst && !box.media.length);
    form.dataset.net = net;

    // What TikTok says its account may do: asked when TikTok's post screen shows, for pictures or for a video.
    const tiktokAccount = to.find((account) => account.network === "tiktok");
    if (tiktokAccount && ready) askCreator(tiktokAccount, video ? "video" : "photo");
    const told = tiktokAccount && creator.info?.account === tiktokAccount.id ? creator.info : null;
    // TikTok's own name for the account (its nickname), where it differs from the handle.
    const nick = told?.name && told.name.toLowerCase() !== String(tiktokAccount.handle || "").toLowerCase() ? told.name : "";
    const asWhom = (account) => (account === tiktokAccount && nick ? `${nick} · ${handleOf(account)}` : handleOf(account));

    // Its head: which network, and as whom.
    fill($("#post-title"), `${name} post`, as.length ? el("span", { class: "edit-as", text: as.map(asWhom).join(", ") }) : null,
      scope.all || (box.project && box.project!==current()?.id && current()) ? el("span",{class:"edit-as",text:" · "+projectName(box.project)}) : null);
    $("#post-words-label").textContent = net === "tiktok" ? "Description" : mediaFirst ? "Caption" : "Words";

    // The plan, in TikTok's editor: drawn again only when its shape changed, never while you type in it.
    // Without its pictures or its video the plan is all there is: it stands on top, open. Once the draft has them
    // the post comes first (as on TikTok's own post screen) and the plan folds away, at the end, behind one key.
    const planBox = $("#post-plan");
    const planKey = $("#post-plan-key");
    const main = planBox.parentNode;
    const folds = net === "tiktok" && (box.media.length > 0 || madeNow());
    const hasPlan = planned();
    planBox.hidden = net !== "tiktok" || (folds && !(hasPlan && box.planOpen));
    planKey.hidden = !(folds && hasPlan);
    planKey.setAttribute("aria-expanded", String(box.planOpen));
    fill(planKey, el("span", { text: `Plan · ${planLine(planNow())}` }), icon("down", 10));
    planKey.onclick = () => {
      box.planOpen = !box.planOpen;
      renderBox();
      if (box.planOpen) fitPlan();
    };
    if (folds && main.lastElementChild !== planBox) main.append(planKey, planBox);
    else if (!folds && main.firstElementChild !== planKey) main.prepend(planKey, planBox);
    const planShape = net === "tiktok" ? String(box.planKey) : "";
    if (planBox.dataset.key !== planShape) {
      planBox.dataset.key = planShape;
      fill(planBox, net === "tiktok" ? planNodes() : null);
      fitPlan();
    }
    const planKind = net === "tiktok" ? box.plan?.kind || "" : "";
    // The words of the slide in sight, for slides made in your template: drawn again only when its shape changed.
    const slideBox = $("#post-slide");
    slideBox.hidden = !madeNow();
    const slideShape = madeNow() ? JSON.stringify([box.at, box.plan.slides.length, slideNow()?.kind, (slideNow()?.pictures || []).map((one) => one.file), [...box.extra], lookNow().outro?.file || ""]) : "";
    if (slideBox.dataset.key !== slideShape) {
      slideBox.dataset.key = slideShape;
      fill(slideBox, madeNow() ? slideNodes() : null);
      for (const field of slideBox.querySelectorAll("textarea")) fit(field);
    }

    // The post, in the network's shape: the picture picked in the strip (the first one at first) or its video, with
    // your words on it where the network shows them so. It is drawn again only when what it shows changed, so a
    // video keeps playing while you type. TikTok shows a picture whole, in its own shape, inside its upright frame:
    // nothing of a slide is cut off. A press on a picture opens it large.
    const first = box.media[0];
    // Which picture, or for slides made in your template which slide, is in sight: one that is there.
    const things = madeNow() ? box.plan.slides.length : box.media.length;
    if (box.at >= things) box.at = Math.max(0, things - 1);
    const shown = first?.kind === "video" ? first : box.media[box.at] || first;
    const many = box.media.length > 1 && first?.kind !== "video";
    const preview = $("#post-preview");
    const key = `${net}|${shown ? `${shown.project}|${shown.file}` : ""}|${box.at}|${box.media.length}|${planKind}`;
    preview.className = cls("edit-preview", net === "tiktok" || (net === "instagram" && first?.kind === "video") ? "is-tall" : net === "instagram" ? "is-portrait" : "is-wide", !first && "is-empty");
    if (madeNow()) madePreview(preview);
    else if (preview.dataset.key !== key) {
      preview.dataset.key = key;
      const step = (name, to, words, glyph) => el("button", { type: "button", class: `edit-step ${name}`, "aria-label": words, title: words, disabled: to < 0 || to >= box.media.length ? "" : null, onclick: () => showAt(to) }, icon(glyph, 12));
      fill(
        preview,
        first
          ? [
              // (The page's fill() takes a list of nodes, not a list inside a list: the video's two parts are spread.)
              ...(shown.kind === "video"
                ? [
                    el("video", { src: srcOf(first), muted: "", loop: "", preload: "metadata", playsinline: "", tabindex: "-1" }),
                    el("button", { type: "button", class: "edit-play", "aria-label": "Play or stop the video", title: "Play or stop the video", onclick: (event) => {
                      const film = event.currentTarget.previousElementSibling;
                      if (film.paused) void film.play().catch(() => {});
                      else film.pause();
                      event.currentTarget.classList.toggle("is-playing", !film.paused);
                    } }, icon("play", 16)),
                  ]
                : [el("img", { src: srcOf(shown), alt: shown.name, class: net === "tiktok" ? "is-whole" : null }), el("button", { type: "button", class: "edit-look", "aria-label": `Look at ${shown.name} large`, title: "Look at it large", onclick: () => lookLarge(box.at) })]),
              box.media.length > 1 ? el("span", { class: "edit-more", text: `${(many ? box.at : 0) + 1} of ${box.media.length}` }) : null,
              many ? step("edit-prev", box.at - 1, "The picture before", "left") : null,
              many ? step("edit-next", box.at + 1, "The next picture", "right") : null,
              mediaFirst ? el("div", { class: "edit-over" }, el("b"), el("strong"), el("span")) : null,
            ]
          : el("button", { type: "button", class: "edit-drop", id: "post-attach", "aria-pressed": String(shelf.open), title: "From the Studio, or from your Mac", onclick: () => void openShelf(!shelf.open) }, icon("clip", 18), el("span", { text: SLOT_WORDS[planKind] || (NETWORKS[net]?.media ? "Add a video or pictures" : "Add pictures or a video") }), NETWORKS[net]?.media ? null : el("small", { text: "Not needed" })),
      );
    }
    // The title of TikTok slides: a field of its own, counted, and shown in bold on the preview.
    const ofSlides = Boolean(tiktokAccount) && net === "tiktok" && (first ? !video : planKind === "slides");
    const titleNow = ofSlides ? String(box.tiktok.title || "").trim() : "";
    $("#post-name").hidden = !ofSlides;
    if (ofSlides) {
      if (document.activeElement !== nameInput && nameInput.value !== (box.tiktok.title || "")) nameInput.value = box.tiktok.title || "";
      const left = TIKTOK_TITLE - lettersOf(titleNow);
      $("#post-name-count").textContent = titleNow ? `${plural(left, "letter")} left` : "";
    }
    const over = preview.querySelector(".edit-over");
    if (over) {
      // As TikTok shows it: the account's name, the title in bold, then the description.
      over.querySelector("b").textContent = as[0] ? (as[0] === tiktokAccount && told?.name ? told.name : handleOf(as[0])) : "";
      over.querySelector("strong").textContent = titleNow;
      over.querySelector("span").textContent = input.value.trim().slice(0, 140);
    }

    // What is added to the post, one more, and the shelf of the Studio's pictures. Made slides have a strip of their own.
    if (madeNow()) madeStrip();
    else {
    $("#post-media").dataset.key = "";
    fill(
      $("#post-media"),
      box.media.length
        ? [
            el(
              "div",
              { class: "post-added" },
              box.media.map((item, at) =>
                el(
                  "span",
                  { class: "post-thing" },
                  // A press on a picture shows it in the preview.
                  item.kind === "video" ? pic(item, "post-thumb") : el("button", { type: "button", class: "post-show", "aria-label": `Show ${item.name} in the preview`, "aria-pressed": String(at === box.at), title: "Show it in the preview", onclick: () => showAt(at) }, pic(item, "post-thumb")),
                  // The first picture is the one TikTok shows as the cover.
                  onTikTok && !video && box.media.length > 1 && at === 0 ? el("span", { class: "post-cover", text: "Cover" }) : null,
                  el("button", { type: "button", class: "post-drop", "aria-label": `Take ${item.name} off the post`, title: "Take it off the post", onclick: () => attach(item) }, icon("x", 10)),
                  // The order of the strip is the order of the post.
                  at > 0 ? el("button", { type: "button", class: "post-move post-earlier", "aria-label": `Move ${item.name} earlier`, title: "Move it earlier", onclick: () => move(at, -1) }, icon("left", 10)) : null,
                  at < box.media.length - 1 ? el("button", { type: "button", class: "post-move post-later", "aria-label": `Move ${item.name} later`, title: "Move it later", onclick: () => move(at, 1) }, icon("right", 10)) : null,
                ),
              ),
            ),
            el("button", { type: "button", class: "btn post-act", id: "post-attach", "aria-pressed": String(shelf.open), title: "Add pictures or a video: from the Studio, or from your Mac", onclick: () => void openShelf(!shelf.open) }, icon("clip", 12), "Add more"),
          ]
        : null,
    );
    }
    $("#post-shelf").hidden = !shelf.open;
    fill($("#post-shelf"), shelf.open ? shelfNode() : null);

    // The cover of a TikTok video: the frame you pick. The slider seeks the preview, so the frame is what you see.
    // It is drawn once per video, and never under your pointer. In the inbox the cover is picked in the TikTok app.
    const coverBox = $("#post-cover");
    const covers = onTikTok && first?.kind === "video" && !box.tiktok.inbox;
    coverBox.hidden = !covers;
    const coverKey = covers ? `${first.project}|${first.file}` : "";
    if (coverBox.dataset.key !== coverKey) {
      coverBox.dataset.key = coverKey;
      const film = preview.querySelector("video");
      const seconds = (box.tiktok.cover ?? 1000) / 1000; // TikTok's own: one second in
      const says = el("b", { id: "post-cover-says", text: `${seconds.toFixed(1)} s` });
      const length = () => (film && Number.isFinite(film.duration) && film.duration > 0 ? Math.floor(film.duration * 10) / 10 : 0);
      const slider = el("input", {
        type: "range",
        id: "post-cover-at",
        class: "edit-range",
        min: "0",
        max: String(length() || 60),
        step: "0.1",
        value: String(seconds),
        "aria-label": "The frame of the video that is its cover",
        oninput: (event) => {
          const at = Number(event.currentTarget.value);
          box.tiktok.cover = Math.round(at * 1000);
          says.textContent = `${at.toFixed(1)} s`;
          const shown = $("#post-preview video");
          if (shown) {
            shown.pause();
            shown.currentTime = at;
            $("#post-preview .edit-play")?.classList.remove("is-playing");
          }
          touched();
        },
      });
      // The clip says how long it is once it is read: the slider runs that far.
      film?.addEventListener("loadedmetadata", () => length() && (slider.max = String(length())), { once: true });
      fill(coverBox, covers ? [el("label", { class: "edit-label", for: "post-cover-at" }, "Cover: the frame at ", says), slider] : null);
    }

    // The network's own settings, each by its name. (TikTok asks you to switch on what people may do: nothing is on for you.)
    const row = (label, ...keys) => el("div", { class: "edit-row" }, el("span", { class: "edit-label", text: label }), el("div", { class: "edit-keys" }, keys));
    const set = (changeIt) => () => {
      changeIt();
      touched();
      renderBox();
    };
    const flag = (flagName, label, title) => el("button", { type: "button", class: `btn make-pill post-tt post-${flagName}`, "aria-pressed": String(box.tiktok[flagName]), title, onclick: set(() => (box.tiktok[flagName] = !box.tiktok[flagName])) }, label);
    // The sound of a TikTok. Pictures: none, music of TikTok's own choice, or a trending track. A video: its own
    // sound, or a track over it (kept under the track, or muted). In the inbox TikTok takes none of it.
    const noSound = () => {
      delete box.tiktok.sound;
      delete box.tiktok.track;
      delete box.tiktok.own;
    };
    const track = box.tiktok.sound === "track" ? box.tiktok.track : null;
    const ofPictures = first ? !video : planKind === "slides";
    const soundKey = (label, on, run, more = {}) => el("button", { type: "button", class: "btn make-pill post-sound", "aria-pressed": String(on), onclick: run, ...more }, label);
    const ownKey = (label, on, run, title) => el("button", { type: "button", class: "btn make-pill post-own", "aria-pressed": String(on), title, onclick: run }, label);
    const trackKey = soundKey(track ? track.name : "Trending track", Boolean(track), () => void openTracks(!tracks.open), { "aria-haspopup": "true", title: track ? `${track.name}, by ${track.artist}. Press to pick another` : "Pick one of TikTok's trending tracks" });
    const promo = box.tiktok.promo || "";
    // Finished in TikTok, the sound is added there (any sound TikTok has): the way out says so, and nothing is asked here.
    const soundRows = box.tiktok.inbox
      ? []
      : [
          row(
            "Sound",
            ofPictures ? soundKey("None", !box.tiktok.sound, set(noSound), { title: "No music" }) : soundKey("In the clip", !track, set(noSound), { title: "The sound your video has" }),
            ofPictures
              ? soundKey(
                  "TikTok picks",
                  box.tiktok.sound === "auto",
                  set(() => {
                    noSound();
                    box.tiktok.sound = "auto";
                  }),
                  { title: "TikTok adds music of its own choice" },
                )
              : null,
            trackKey,
          ),
          track && !ofPictures
            ? row(
                "Your clip's own sound",
                ownKey("Keep it", box.tiktok.own !== "mute", set(() => delete box.tiktok.own), "The track plays quietly under it"),
                ownKey("Mute it", box.tiktok.own === "mute", set(() => (box.tiktok.own = "mute")), "Only the track is heard"),
              )
            : null,
          // TikTok adds no music of its own to a post with a promotion label: only a commercial track goes with it.
          ofPictures && box.tiktok.sound === "auto" && ["brand", "paid", "both"].includes(promo) ? el("p", { class: "edit-note", text: "With a promotion label TikTok adds no music of its own. Pick a commercial track, or finish the post in TikTok." }) : null,
          // TikTok's trending tracks open right under the keys that ask for them.
          tracks.open ? tracksNode() : null,
        ];
    // In TikTok's own editor the sound stands under the way it goes out: that way decides what sound it can carry.
    // In another network's editor it stands with TikTok's other settings.
    // The list of tracks keeps its place over a redraw: hearing a track draws it again.
    const listAt = form.querySelector("#post-tracks .tracks-list")?.scrollTop || 0;
    const soundBox = $("#post-sound");
    soundBox.hidden = !(onTikTok && net === "tiktok" && soundRows.length);
    fill(soundBox, onTikTok && net === "tiktok" ? soundRows : null);
    // How it goes out: from here, or finished in the TikTok app. Each way says what it carries, and the way you
    // took is remembered for the next post. In another network's editor it stands with TikTok's other settings.
    const routeTo = (inbox) =>
      set(() => {
        Object.assign(box.tiktok, { inbox, routed: true });
        prefs.socials.inbox = inbox;
        savePrefs();
      });
    const routeKey = (name, on, run, words, carries) => el("button", { type: "button", class: `route-key ${name}`, role: "radio", "aria-checked": String(on), onclick: run }, el("i", { class: "route-dot", "aria-hidden": "true" }), el("span", {}, el("b", { text: words }), el("small", { text: carries })));
    const routeKeys = [
      routeKey("post-direct", !box.tiktok.inbox, routeTo(false), "Post it from here", video ? "It goes out now or at its time, for everyone. The sound: the clip's own, or a commercial track." : "It goes out now or at its time. The sound: TikTok's pick, or a commercial track."),
      routeKey("post-inbox", box.tiktok.inbox, routeTo(true), "Finish it in TikTok", video ? "It lands in your TikTok inbox. There you pick the cover, the sound, who can watch it and the labels, and post it. None of that is sent from here." : "It lands in your TikTok inbox. There you add any sound TikTok has and the AI label, pick who can watch it, and post it. None of that is sent from here."),
    ];
    const routeBox = $("#post-route");
    routeBox.hidden = !(onTikTok && net === "tiktok");
    fill(routeBox, onTikTok && net === "tiktok" ? routeKeys : null);

    // Who can watch it: your own pick each time, from the choices TikTok says this account has. Nothing is preset.
    const seenChoices = TIKTOK_SEEN_BY.filter(([id]) => !told?.seenBy?.length || told.seenBy.includes(id));
    const seenNow = TIKTOK_SEEN_BY.find(([id]) => id === box.tiktok.privacy)?.[1] || "";
    // What people may do: off until you switch it on, and greyed out where it is off in the TikTok app.
    const OFF_IN_TIKTOK = { comment: "Comments are off in your TikTok settings", duet: "Duets are off in your TikTok settings", stitch: "Stitches are off in your TikTok settings" };
    const lets = (flagName, label, title) => (told && told[flagName] === false ? el("button", { type: "button", class: `btn make-pill post-tt post-${flagName}`, "aria-pressed": "false", "aria-disabled": "true", title: OFF_IN_TIKTOK[flagName] }, label) : flag(flagName, label, title));
    // The promotion label (TikTok: content disclosure): off at first; switched on, it asks what the post promotes.
    const offered = (kind) => !told?.promo?.length || told.promo.includes(kind);
    const promoOf = (brand, paid) => (brand && paid ? "both" : brand ? "brand" : paid ? "paid" : "open");
    const brandOn = ["brand", "both"].includes(promo);
    const paidOn = ["paid", "both"].includes(promo);
    const promoKey = (name, label, on, run, title) => el("button", { type: "button", class: `btn make-pill ${name}`, "aria-pressed": String(on), title, onclick: run }, label);
    fill(
      $("#post-rows"),
      onTikTok
        ? [
            net === "tiktok" ? null : el("p", { class: "edit-sub", text: "On TikTok" }),
            ...(net === "tiktok" ? [] : [el("div", { class: "edit-route", role: "radiogroup", "aria-label": "How it goes out" }, routeKeys), ...soundRows]),
            // Finished in TikTok: who can watch it, comments and the labels are set there. The way out says so, and
            // nothing of it is asked here.
            ...(box.tiktok.inbox
              ? []
              : [
                  row(
                    "Who can watch",
                    el(
                      "button",
                      { type: "button", class: cls("btn make-pill post-seen", !seenNow && "is-asking"), "aria-haspopup": "menu", title: "Who can watch it on TikTok", onclick: (event) => openMenu(event.currentTarget, [{ title: "Who can watch it on TikTok" }, ...seenChoices.map(([id, label]) => ({ label, on: box.tiktok.privacy === id, run: set(() => (box.tiktok.privacy = id)) }))]) },
                      seenNow || "Pick who can watch",
                      icon("down", 10),
                    ),
                  ),
                  row("Let people", lets("comment", "Comment", "Let people comment on it"), video ? lets("duet", "Duet", "Let people make a duet with it") : null, video ? lets("stitch", "Stitch", "Let people stitch it") : null),
                  row(
                    "Labels",
                    el("button", { type: "button", class: "btn make-pill post-ai", "aria-pressed": String(box.tiktok.ai), title: "TikTok asks to be told when a picture or a video was made with AI", onclick: set(() => (box.tiktok.ai = !box.tiktok.ai)) }, "Made with AI"),
                    promoKey("post-promo", "Promotes something", Boolean(promo), set(() => (promo ? delete box.tiktok.promo : (box.tiktok.promo = "open"))), "TikTok asks to be told when a post promotes you, your business or someone else's brand"),
                  ),
                  promo
                    ? row(
                        "It promotes",
                        offered("brand") ? promoKey("post-brand", "Your brand", brandOn, set(() => (box.tiktok.promo = promoOf(!brandOn, paidOn))), "You, or your own business") : null,
                        offered("paid") ? promoKey("post-paid", "Branded content", paidOn, set(() => (box.tiktok.promo = promoOf(brandOn, !paidOn))), "Someone else's brand, for a payment or another reward") : null,
                      )
                    : null,
                  promo ? el("p", { class: "edit-note post-promo-note", text: PROMO_SHOWS[promo] || "" }) : null,
                ]),
          ]
        : null,
    );

    const trackList = form.querySelector("#post-tracks .tracks-list");
    if (trackList && listAt) trackList.scrollTop = listAt;

    // Where it goes: this network's account stays on; your other accounts add a copy there.
    const fromStudio = box.fromStudio;
    const others = about.accounts.length > 1 || ((fromStudio || !as.length) && mine.length > 0);
    $("#post-to-row").hidden = !others;
    fill(
      $("#post-to"),
      others
        ? [...mine, ...(!fromStudio || as.length ? about.accounts.filter((account) => account.network !== net) : [])].map((account) => {
            const on = box.to.has(account.id);
            const stays = on && account.network === net && as.length === 1;
            return el(
              "button",
              { type: "button", class: "btn make-pill post-acct", "aria-pressed": String(on), "aria-disabled": stays ? "true" : null, title: stays ? `This post is ${name}'s: its account stays on` : `${NETWORKS[account.network].name}: ${handleOf(account)}`, onclick: () => toggle(account) },
              el("i", { class: "post-check", "aria-hidden": "true" }, on ? icon("check", 11) : null),
              fromStudio && account.network === net ? `${name} ${handleOf(account)}` : labelOf(account),
            );
          })
        : null,
    );

    // The foot: keep it, give it a time, or post it. Asked once more, the line says where it goes.
    const side = $("#post-send-side");
    const where = to.map(account => account.network === "tiktok" && box.tiktok.inbox ? `${destination(account)} inbox` : destination(account));
    // All of it goes to your TikTok inbox: nothing is public until you post it in the TikTok app, and the keys say so.
    const toInbox = box.tiktok.inbox && to.length > 0 && to.every((account) => account.network === "tiktok");
    const not = el("button", { type: "button", class: "btn", onclick: () => ((box.step = ""), renderBox(), input.focus()) }, "Not yet");
    // TikTok takes no post unless you looked at it and agree to its terms: asked here, each time.
    const agree = onTikTok
      ? el(
          "label",
          { class: "post-agree" },
          el("input", { type: "checkbox", id: "post-agree", checked: box.agreed ? "" : null, onchange: (event) => ((box.agreed = event.currentTarget.checked), renderBox()) }),
          // With branded content you agree to TikTok's Branded Content Policy as well (TikTok's own line for it).
          el("span", {}, "I looked at the post, and agree to TikTok's ", paidOn && !box.tiktok.inbox ? [el("a", { class: "link-btn", href: TIKTOK_BRANDED, target: "_blank", rel: "noopener" }, "Branded Content Policy"), " and "] : null, el("a", { class: "link-btn", href: TIKTOK_MUSIC, target: "_blank", rel: "noopener" }, "Music Usage Confirmation")),
        )
      : null;
    const held = box.busy || !some || Boolean(blocked) || (onTikTok && !box.agreed);
    if (box.step === "post") {
      fill(side, el("span", { class: "post-ask", text: toInbox ? `Send to ${listOf(where)}. Nothing is public until you post it there.` : `Post now to ${listOf(where)}?` }), agree, not, el("button", { type: "button", class: "send", id: "post-go", disabled: held ? "" : null, onclick: () => void send() }, el("span", { text: toInbox ? (box.busy ? "Sending" : "Send now") : box.busy ? "Posting" : "Post now" }), icon("up", 14)));
      if (!agree) $("#post-go").focus();
    } else if (box.step === "time") {
      const soon = new Date(Date.now() + 3_600_000);
      soon.setMinutes(0, 0, 0);
      const field = el("input", { type: "datetime-local", id: "post-time", class: "post-time", "aria-label": "When it goes out", value: box.when || fieldTime(new Date(soon.getTime() + 3_600_000)), min: fieldTime(new Date()), oninput: (event) => (box.when = event.currentTarget.value) });
      const go = () => {
        const time = new Date(field.value);
        if (Number.isNaN(time.getTime())) return flash("Pick a day and a time first.");
        if (time.getTime() < Date.now() + 60_000) return flash("Pick a time that is still ahead.");
        void send(time.toISOString());
      };
      fill(side, el("span", { class: "post-ask", text: `To ${listOf(where)}, at` }), field, agree, not, el("button", { type: "button", class: "send", id: "post-go", disabled: held ? "" : null, onclick: go }, el("span", { text: box.busy ? "Scheduling" : "Schedule" }), icon("up", 14)));
    } else {
      const wait = Boolean(blocked) || !some || box.busy;
      fill(
        side,
        el("button", { type: "button", class: "btn post-keep", id: "post-keep", disabled: !some || box.busy ? "" : null, title: "Keep it as a draft. Nothing goes out.", onclick: () => void saveDraft() }, "Save draft"),
        el("button", { type: "button", class: "btn post-later", id: "post-later", disabled: wait ? "" : null, title: blocked || "Pick a time for it to go out", onclick: () => ((box.step = "time"), (box.agreed = false), renderBox()) }, "Schedule"),
        el("button", { type: "submit", class: "send", id: "post-send", disabled: wait ? "" : null, title: blocked || "Post it now. You are asked once more first." }, el("span", { text: toInbox ? "Send to your TikTok inbox" : names.length && names.length <= 2 ? `Post to ${listOf(names)}` : "Post" }), icon("up", 14)),
      );
    }

    // Under the words: what is in the way, or how much room is left on the tightest network.
    const hint = $("#post-hint");
    const count = $("#post-count");
    const canPost = ready && mine.length > 0;
    const problem = some && canPost && problems.length ? problems[0].words : "";
    // A planned TikTok without its clip or its pictures yet is no fault: the foot says what it waits for.
    // Slides made in your template wait for their drawings: the server's draft says how they stand, not the editor's.
    const kept = box.editing ? about.posts.get(box.editing) : null;
    const noOutro = madeNow() ? box.plan.slides.findIndex((slide) => !drawable(slide, lookNow())) : -1;
    const waits = !canPost ? "" : noOutro >= 0 ? `Slide ${noOutro + 1} needs your outro picture: press it, and pick one.` : madeNow() ? (madeOf(kept?.plan) ? planWaits(kept.plan, kept.media) : "The slides are drawn once the draft is kept.") : planWaits(planNow(), box.media);
    // Nor is a choice that is still yours to make: the foot names it calmly.
    const pick = some && canPost && !problem && picks.length ? picks[0].words : "";
    hint.textContent = (canPost && !as.length ? blocked : "") || waits || problem || pick || (canPost ? "Nothing goes out until you press Post." : `${blocked}. Until then you can keep it as a draft.`);
    hint.classList.toggle("is-wrong", Boolean(problem) && !waits);
    const room = (to.length ? to.map((account) => account.network) : NETWORKS[net] ? [net] : []).map((id) => [NETWORKS[id], NETWORKS[id].most - lettersOf(input.value)]).sort((a, b) => a[1] - b[1])[0];
    const said = (!problem || waits) && some && room ? `${plural(room[1], "letter")} left on ${room[0].name}` : "";
    count.textContent = said;
    count.hidden = !said;
    input.placeholder = form.classList.contains("is-drop") ? "Drop pictures or a video to add them to the post" : box.media.length ? "Say something about it" : "What do you want to post?";
    // LinkedIn: the post as its feed shows it, cut where "…see more" comes.
    const feedBox = $("#post-feed");
    feedBox.hidden = net !== "linkedin";
    const firstPicture = box.media.find((item) => item.kind !== "video");
    fill(feedBox, net === "linkedin" ? linkedin.foldNode({ text: input.value, name: as[0]?.name || "", picture: firstPicture ? srcOf(firstPicture) : "" }) : null);
  }

  // ---------------------------------------------------------------- pictures and videos: the Studio's shelf
  function shelfNode() {
    const project = projects().find((one) => one.id === shelf.project);
    const things = shelf.items.filter((item) => item.file && (shelf.pick ? mediaKindOf(item.name) === "picture" : mediaKindOf(item.name)));
    const asked = { cover: "Your photo for the cover", point: `A picture for slide ${(shelf.pick?.at ?? 0) + 1}`, outro: "Your outro picture" }[shelf.pick?.role];
    return el(
      "div",
      { class: "post-shelf" },
      el(
        "div",
        { class: "post-shelf-head" },
        el("b", { text: asked || "From the Studio" }),
        el(
          "button",
          {
            type: "button",
            class: "btn make-pill post-shelf-project",
            disabled: box.fromStudio,
            title: box.fromStudio ? "This draft uses files from its own project" : "Show another project",
            onclick: (event) => openMenu(event.currentTarget, [{ title: "Project" }, ...projects().map((one) => ({ label: one.name, on: one.id === shelf.project, run: () => void openShelf(true, one.id, shelf.pick) }))]), // a picture for a slide is still asked for there
          },
          project?.name || "Project",
          box.fromStudio ? null : icon("down", 10),
        ),
        el("button", { type: "button", class: "btn make-pill", id: "post-from-mac", onclick: () => $("#post-pick").click() }, icon("plus", 12), "From your Mac"),
        el("button", { type: "button", class: "icon-btn post-shelf-close", "aria-label": "Close", title: "Close", onclick: () => void openShelf(false) }, icon("x", 12)),
      ),
      shelf.loading
        ? el("p", { class: "post-shelf-none", text: "Looking" })
        : things.length
          ? el(
              "div",
              { class: "post-shelf-row" },
              things.map((item) => {
                const thing = { project: shelf.project, file: item.file, name: item.name, kind: mediaKindOf(item.name), made: String(item.id || "").startsWith("studio:") };
                const on = !shelf.pick && box.media.some((one) => one.project === thing.project && one.file === thing.file);
                return el("button", { type: "button", class: cls("post-shelf-item", on && "is-on"), "aria-pressed": String(on), title: shelf.pick ? `Use ${item.name}` : on ? `Take ${item.name} off the post` : `Add ${item.name}`, onclick: () => (shelf.pick ? pickPicture(thing) : attach(thing)) }, pic(thing, "post-thumb"), on ? el("i", { class: "post-shelf-check" }, icon("check", 11)) : null);
              }),
            )
          : el("p", { class: "post-shelf-none", text: "No pictures or videos in this project yet. Make one in the Studio, or add one from your Mac." }),
    );
  }

  async function openShelf(on, projectId = "", pick = null) {
    const request = shelf.request = {};
    shelf.open = on;
    shelf.pick = on ? pick : null;
    $("#post-preview").dataset.key = ""; // its button says whether the shelf is open
    if (!on) return renderBox();
    shelf.loading = true;
    if (box.fromStudio) shelf.project = box.project;
    else if (projectId) shelf.project = projectId;
    renderBox();
    if (!shelf.project) {
      // The Studio's own project, or, when nothing was made there yet, the project where the most was made.
      const counts = (await api("/api/studio").catch(() => ({}))).counts || {};
      if (request !== shelf.request) return;
      const mine = studioProject()?.id || "";
      shelf.project = counts[mine] ? mine : Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || mine || projects()[0]?.id || "";
    }
    try {
      const items = shelf.project ? (await api(`/api/projects/${encodeURIComponent(shelf.project)}/made`)).items : [];
      if (request !== shelf.request) return;
      shelf.items = items;
    } catch (err) {
      if (request !== shelf.request) return;
      shelf.items = [];
      flash(err.message);
    }
    shelf.loading = false;
    renderBox();
  }

  /** Files are carried over the window (or no longer): the editor says what a drop does. */
  function dragging(on) {
    form.classList.toggle("is-drop", on);
    view.classList.toggle("is-drop", on);
    renderBox();
  }

  /** Files from your Mac: each is kept in the shelf's project first, then added to the post. With the editor away, a new post opens for them. */
  async function bring(files) {
    const project = (box.open && box.project) || current()?.id || shelf.project || studioProject()?.id || projects()[0]?.id || "";
    if (!project || !files.length) return;
    if (!box.open) await newPost();
    if (!box.open) return;
    let wrong = "";
    for (const file of files) {
      const kind = mediaKindOf(file.name);
      if (!kind) {
        wrong = `${file.name} is not a picture or a video the tab can post.`;
        continue;
      }
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(project)}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) }, body: file });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
        if (shelf.pick && kind === "picture") pickPicture({ project, file: data.file, name: data.name, kind });
        else if (!box.media.some((one) => one.project === project && one.file === data.file)) attach({ project, file: data.file, name: data.name, kind });
      } catch (err) {
        wrong = `Could not take ${file.name || "that file"}. ${err.message}`;
      }
    }
    flash(wrong);
    if (shelf.open) void openShelf(true);
  }

  // ---------------------------------------------------------------- your Zernio key, and connecting an account
  async function saveKey(event) {
    event.preventDefault();
    Object.assign(setup, { saving: true, wrong: "" });
    renderDeck();
    try {
      const said = await api("/api/socials-key", { key: setup.typed });
      Object.assign(about, { state: said.state, problem: said.problem, accounts: said.accounts, more: said.more });
      setup.typed = ""; // connected: the step has done its work
    } catch (err) {
      setup.wrong = err.message;
    }
    setup.saving = false;
    render();
    redrawSide();
  }

  /** Connect an account, one per network: the ones that need it again say so. */
  const connectItems = () =>
    Object.entries(NETWORKS).map(([network, net]) => {
      const again = about.accounts.some((account) => account.network === network && account.again);
      return { label: `Connect ${net.name}`, hint: again ? "It needs connecting again" : `On ${net.name}'s own page, in your browser`, icon: "plus", run: () => void connectTo(network) };
    });

  /** The server asks Zernio for the network's own page, and your browser opens it. The tab hears when it is done. */
  async function connectTo(network) {
    try {
      const { url } = await api("/api/socials-connect", { network });
      window.open(url, "_blank", "noopener");
      flash(`Finish on ${NETWORKS[network].name}'s page in your browser. The account shows here once you allow it.`);
    } catch (err) {
      flash(err.message);
    }
  }

  // ---------------------------------------------------------------- the top bar, and the list on the side
  function renderTop() {
    if (activeProject) {
      const title=scope.all ? "All accounts" : current()?.name || "All accounts";
      scopeButton.title = "Drafts and delivery · "+title;
      scopeButton.setAttribute("aria-label","Socials project · "+title);
      fill(scopeButton,el("span",{text:title}),icon("down",12));
    }
    const row = $("#net-tabs");
    const focused = row.contains(document.activeElement) && document.activeElement.dataset.net;
    const selected = row.querySelector('[aria-selected="true"]')?.dataset.net;
    const left = row.scrollLeft;
    fill(row, about.loaded ? tabs().map(tabNode) : null);
    row.scrollLeft = left;
    if (focused) [...row.children].find(tab=>tab.dataset.net===focused)?.focus({preventScroll:true});
    if (selected !== front()) row.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
    const link = $("#socials-link");
    const ready = about.state === "ready";
    link.hidden = !about.loaded || about.state === "key";
    fill(link, el("i", { class: cls("source-dot", ready && "is-ready"), "aria-hidden": "true" }), el("span", {}, ready ? plural(about.accounts.length, "account") : "Check the key", el("span", { class: "zernio-more", text: ready ? " connected" : " for posting" })));
    link.title = ready ? "The accounts you post to" : "Your posting key was not accepted";
  }

  function linkMenu(anchor) {
    openMenu(anchor, [
      { title: "Your accounts" },
      ...(about.state === "ready" ? [...connectItems(), "-"] : []),
      { label: "Read my accounts again", hint: "After you connected or removed one", icon: "again", run: () => void load(true) },
      { label: "Open the posting service", icon: "right", run: () => window.open(ZERNIO, "_blank", "noopener") },
      "-",
      { label: "Take the key away", hint: "What is scheduled stays scheduled", icon: "x", run: () => void forget() },
    ]);
  }

  async function forget() {
    try {
      const said = await api("/api/socials-forget", {});
      Object.assign(about, { state: said.state, problem: said.problem, accounts: said.accounts, more: said.more });
    } catch (err) {
      flash(err.message);
    }
    render();
    redrawSide();
  }

  // An account filter is only for browsing. It never adds a publishing recipient.
  async function browseAccount(account) {
    if (box.open && !(await closeBox())) return;
    const chosen = scope.account === account.id;
    await go(account.network);
    scope.account=chosen || solo(account.network) ? "" : account.id;
    drawn.net="";
    render();
    redrawSide();
  }

  /** The list on the side while the tab is open: your accounts. */
  function side() {
    const names = about.more.map((name) => name.charAt(0).toUpperCase() + name.slice(1));
    return el(
      "div",
      { class: "studio-side socials-side" },
      el("p", { class: "studio-side-head", text: "Accounts" }),
      about.accounts.length
        ? el(
            "ul",
            { class: "chats socials-accounts" },
            about.accounts.map((account) =>
              el(
                "li",
                { class: "socials-account" },
                el("button", { type: "button", class: "socials-account-go", "aria-current": account.network === front() && (solo(account.network) || scope.account === account.id) ? "true" : null, title: scope.account===account.id ? "Show every "+netName(account.network)+" account" : "Browse "+destination(account), onclick: () => void browseAccount(account) }, networkMark(account.network), el("b", { text: NETWORKS[account.network].name }), el("span", { text: handleOf(account) }), account.again ? el("small", { class: "socials-again", text: "Connect it again" }) : null),
              ),
            ),
          )
        : el("p", { class: "socials-side-note", text: about.state === "ready" ? "None of your X, LinkedIn, TikTok or Instagram accounts is connected yet. Each network's tab has its Connect." : "They show here once your posting key is in." }),
      names.length ? el("p", { class: "socials-side-note", text: `Also connected, not used here yet: ${listOf(names)}.` }) : null,
      about.problem ? el("p", { class: "socials-side-note is-wrong", text: about.problem }) : null,
    );
  }

  function render() {
    renderTop();
    renderDeck();
    renderBox();
  }

  // ---------------------------------------------------------------- showing it
  /** Show the tab in place of the chat, or step aside. */
  /** Bring a draft up in the editor, under its network: from a card in a chat. The tab is in sight already. */
  async function openDraft(net, id, delivered) {
    if (delivered && delivered.id === id && delivered.where === "draft") {
      if (current()?.id && delivered.project!==current().id) return;
      about.posts.set(id, delivered);
    } else if (!about.loaded) await load();
    if (box.open && box.editing !== id && !(await closeBox())) return;
    if (net && tabs().includes(net) && front() !== net) await go(net);
    if (!about.open || (net && tabs().includes(net) && front() !== net)) return;
    const post = about.posts.get(id);
    if (post?.where === "draft") {
      if (!visibleProject(post)) scope.all = true;
      scope.account = "";
      await edit(post);
    }
    else flash(post ? "That one is not a draft any more." : "That draft is not here any more.", true);
  }

  function show(on) {
    about.open = on;
    $("#app").classList.toggle("is-socials", on);
    view.hidden = !on;
    if (!on) return;
    if (scope.last !== current()?.id) {
      scope.last=current()?.id;
      scope.all=false;
      scope.account="";
      drawn.net="";
      if (box.open && box.project !== current()?.id) void closeBox();
      else shelf.project="";
    }
    $("#stage").hidden = true;
    render();
    void load();
    void feedColumns.load();
    void writers.load();
  }

  fill($("#post-close"), icon("x", 14));
  input.addEventListener("input", () => {
    grow();
    flash("");
    touched();
    renderBox();
  });
  // The title of TikTok slides: kept with the draft as it is typed. Return goes on to the description: a post is
  // never sent by a slip of the finger.
  nameInput.addEventListener("input", () => {
    if (nameInput.value.trim()) box.tiktok.title = nameInput.value;
    else delete box.tiktok.title;
    flash("");
    touched();
    renderBox();
  });
  nameInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
    event.preventDefault();
    if (event.metaKey || event.ctrlKey) form.requestSubmit();
    else input.focus();
  });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return; // still typing with an input method
    // Return is a new line: a post is never sent by a slip of the finger. ⌘Return asks to post.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  // Escape steps back: out of the asking, then out of the editor (what is in it is kept as a draft).
  form.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    if (box.step) {
      box.step = "";
      renderBox();
      input.focus();
    } else void closeBox();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (box.step || $("#post-send")?.disabled !== false) return;
    Object.assign(box, { step: "post", agreed: false });
    renderBox();
  });
  $("#post-close").addEventListener("click", () => void closeBox());
  // The window got wider or narrower: the plan's lines wrap anew.
  window.addEventListener("resize", () => box.open && fitPlan());
  $("#socials-link").addEventListener("click", (event) => linkMenu(event.currentTarget));
  $("#post-pick").addEventListener("change", (event) => {
    const files = [...event.currentTarget.files];
    event.currentTarget.value = "";
    void bring(files);
  });

  // Transfer only the reviewed text. Native publishing still owns the account,
  // actual media files, validation, scheduling and final confirmation.
  async function openCopy(project, { network, text }) {
    if (!tabs().includes(network)) return flash("This network is unavailable. Your saved copy is still in Socials.", true);
    if (box.open && !(await closeBox())) return;
    await go(network);
    if (front() !== network || box.open) return;
    await newPost();
    if (!box.open || box.net !== network) return;
    box.project = project;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles:true }));
    render();
    flash("Draft copy ready. Attach the final media and review the account before posting.");
    input.focus();
  }

  return { show, openCopy, go, openDraft, networkMark, netName, side, onEvent, onFeeds: (said) => feedColumns.onEvent(said), onWriter: (said) => writers.onEvent(said), onComment: (said) => writers.onComment(said), redraw: () => about.open && (renderTop(), renderDeck()), bring, dragging, isOpen: () => about.open };
}
