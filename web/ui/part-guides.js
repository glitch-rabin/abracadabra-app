// The set-up guide of each part: what it needs from you, in order, what it costs, and where to go for it.
//
// One small sheet. It opens when a part is switched on in Settings, the first time a part picked on the welcome is
// opened, and from "Needs …" wherever the part is listed. It only tells and takes you there: a key is
// typed in the part itself, never here.
import { SOURCES } from "../feeds-rules.js";

/** Where the key of the posting service is made. On the page it is only ever called "the posting service". */
export const POSTING_KEYS = "https://zernio.com/dashboard/api-keys";

/**
 * `steps`: { key, title, text, tag, link: [words, address] }. `key` ties a step to what the app knows is done.
 * `go`: the button that takes you to the part. `also`: another part this one needs switched on.
 */
export const GUIDES = {
  studio: {
    lead: "Studio makes things through a service you have an account with. One of these two is enough.",
    steps: [
      { key: "kie", title: "Kie.ai", text: "Many models behind one key. Buy credits there, then paste the key in Studio.", link: ["Get a key", "https://kie.ai/api-key"] },
      { key: "higgsfield", title: "Higgsfield", text: "Works through Higgsfield's own program and your sign-in, so there is no key to paste. Studio shows you how to install it." },
    ],
    note: "What you make is paid with your credits there.",
    go: "Open Studio",
  },
  socials: {
    lead: "You can write drafts right away. The rest needs a key, so add only what you use.",
    steps: [
      { key: "posting", title: "To post", text: "A key for the posting service. Then connect each account in your browser. X charges for each post, so the service asks for a card before it connects X.", link: ["Get a key", POSTING_KEYS] },
      { key: "x", title: "To read X", text: "An API token from X. You buy credits there and pay for each post you read, about half a cent.", link: ["Get a token", SOURCES.x.where] },
      { key: "scrapecreators", title: "To read TikTok, Instagram, YouTube and LinkedIn", text: "One ScrapeCreators key for all four. The first 100 requests are free.", link: ["Get a key", SOURCES.scrapecreators.where] },
    ],
    note: "Nothing is posted until you say so. Your keys stay in this Mac's Keychain.",
    go: "Open Socials",
  },
  analytics: {
    lead: "Your own numbers as reports. In the sidebar it is called Growth. One source is enough to start.",
    steps: [
      { title: "Google Analytics and Search Console", text: "The longest set-up, but only once per Mac. You make a project in Google Cloud, download one file and choose it here. The app shows each step.", link: ["Open Google Cloud", "https://console.cloud.google.com/auth/clients"] },
      { title: "Meta Ads", text: "Your ad account's number and an access token that has ads_read." },
      { title: "Promptwatch", text: "A Promptwatch key, if you track what AI answers say about you." },
    ],
    note: "The app only reads these numbers.",
    go: "Open Growth",
  },
  team: {
    lead: "I built this one for my own team. It will probably not work for you, but gl lol.",
    steps: [{ title: "AgentMail", text: "Mailboxes made for agents. Paste your key in the inbox, pick a project for each mailbox, and its mail arrives there.", link: ["Open AgentMail", "https://www.agentmail.to/"] }],
    go: "Open the inbox",
  },
  connections: {
    lead: "For tools your agents do not have yet. What they are already connected to works without this part.",
    steps: [{ title: "An account with each tool", text: "Pick a tool from the list and it tells you what it wants: a key, a sign-in, or nothing." }],
    go: "Open Connections",
  },
  tools: {
    lead: "Nothing to set up. Ask an agent to build you a small tool and it shows up here.",
    steps: [{ title: "Your yes", text: "A tool an agent wrote waits for your yes before its first run." }],
    go: "Open Tools",
  },
  phone: {
    lead: "Read and answer your chats from your phone.",
    steps: [
      { title: "At home", text: "Phone and Mac on the same Wi-Fi. Turn on the link in Settings and scan the code with your phone." },
      { title: "Away from home", tag: "Optional", text: "Tailscale on both, or cloudflared on this Mac.", link: ["Get Tailscale", "https://tailscale.com/download"] },
    ],
    note: "On Wi-Fi the link is not encrypted. Use it at home, not on a network you share with strangers.",
    go: "Open Phone",
  },
  mac: {
    lead: "Agents can use one Mac app that you pick, and ask you before every action.",
    steps: [
      { title: "Switch on Connections too", text: "That is where you pick the app." },
      { title: "Allow it once", text: "macOS asks for the Accessibility permission. The app takes you to the right setting." },
    ],
    go: "Pick an app",
    also: "connections",
  },
};

/**
 * `on(id)`: is this part on? `go(id)`: take me to it. `known(id)`: a promise of { stepKey: true } for what is set up
 * already. `later`: { get, set } for the parts whose guide is still to come at their first opening.
 */
export function createPartGuide({ el, icon, on = () => true, go = () => {}, known = async () => ({}), later = { get: () => [], set: () => {} } }) {
  let sheet = null;

  function close() {
    sheet?.close();
    sheet?.remove();
    sheet = null;
  }

  const forget = (id) => later.get().includes(id) && later.set(later.get().filter((one) => one !== id));

  function stepRow(step) {
    return el(
      "li",
      { "data-step": step.key || null },
      el("div", { class: "guide-head" }, el("b", { text: step.title }), step.tag ? el("small", { text: step.tag }) : null),
      el("p", { text: step.text }),
      step.link ? el("a", { class: "link-btn", href: step.link[1], target: "_blank", rel: "noopener" }, step.link[0]) : null,
    );
  }

  /** Say at a step that it is done, once the app has looked. No answer changes nothing. */
  async function mark(id, mine) {
    const done = await known(id).catch(() => ({}));
    if (sheet !== mine) return;
    for (const row of mine.querySelectorAll("[data-step]")) {
      if (done[row.dataset.step]) row.querySelector(".guide-head").append(el("small", { class: "guide-done" }, icon("check", 12), "Set up"));
    }
  }

  /** Open the guide of one part. `name`: how the part is called on the page. */
  function open(id, name) {
    const guide = GUIDES[id];
    if (!guide) return;
    close();
    forget(id);
    // On the welcome there is nowhere to go yet, and a part that is off cannot be opened.
    const there = on(id) && (!guide.also || on(guide.also)) && !document.querySelector("#welcome");
    const mine = el(
      "dialog",
      { id: "part-guide", class: "part-guide glass-pop", "data-guide": id, "aria-labelledby": "part-guide-title" },
      el("h2", { id: "part-guide-title", text: name }),
      el("p", { class: "guide-lead", text: guide.lead }),
      el("ul", { class: "guide-steps" }, guide.steps.map(stepRow)),
      guide.note ? el("p", { class: "guide-note", text: guide.note }) : null,
      el(
        "div",
        { class: "confirm-keys" },
        el("button", { type: "button", class: "btn guide-close", text: there ? "Later" : "Got it", onclick: close }),
        there ? el("button", { type: "button", class: "btn btn-you guide-go", text: guide.go, onclick: () => (close(), go(id)) }) : null,
      ),
    );
    mine.addEventListener("cancel", (event) => (event.preventDefault(), close()));
    mine.addEventListener("click", (event) => event.target === mine && close()); // a click beside the sheet
    sheet = mine;
    document.body.append(mine);
    mine.showModal();
    mine.querySelector(".guide-go, .guide-close").focus();
    void mark(id, mine);
  }

  /** A part was opened: its guide comes now if it was picked on the welcome and never explained. */
  function first(id, name) {
    if (id && later.get().includes(id) && on(id)) open(id, name);
  }

  return { open, first, close };
}
