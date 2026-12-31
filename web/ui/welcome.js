// The welcome of a new machine: four short steps over the workspace, which stays out of reach until they
// are done.
//   1. Connect one agent     the agent programs found here, each with its state and the one step that is left
//   2. Pick your parts       everything beyond chats is a switch, off until you pick it
//   3. Make it yours         a wallpaper, your own photo, light or dark: it changes behind the welcome as you pick
//   4. Where is your work?   look for your project folders now, or just chat
// A machine that already has chats never sees it (server/parts.mjs keeps "welcomed").

const STEPS = ["agents", "parts", "look", "project"];
const READY = new Set(["ready", "working"]);
// The order of the first step: what answers first, then what needs one step, then what is not here.
const RANK = { ready: 0, working: 0, checking: 2, "sign-in": 3, off: 4, missing: 5 };
/** Here, and nothing on this Mac can say whether it is signed in: after the ones that said so, before the rest. */
const unknown = (agent) => READY.has(agent.status) && agent.checked === "unknown";
// One the app can fetch by itself is one press away, so it comes before what needs an installer or is not known here.
const rank = (agent) => (unknown(agent) ? 1 : agent.status === "missing" && agent.get?.here ? 3.5 : (RANK[agent.status] ?? 6));
const TOO_LONG = 8000; // a check takes a few seconds: one that says "checking" for longer is asked again
const STATE_WORDS = { ready: "Ready", working: "Ready", checking: "Checking", "sign-in": "Needs a sign-in", off: "Not ready", missing: "Not on this Mac" };

/**
 * `host`: what the page hands over. `mark(id, off)`: an agent's face. `signIn(id)` and `install(id)`: the page's
 * own ways to start a sign-in or an installer. `parts`: the page's parts (web/ui/parts.js).
 * `look(again)`: the page's own controls for the look, { tiles, photo, theme }; `again` is called after a pick.
 * `onDone(choice)`: the welcome is over; choice is "find" (look for my project folders) or "chat".
 */
export function createWelcome({ $, el, icon, api, state, mark, signIn, install, parts, look, flash = () => {}, onDone = () => {} }) {
  let root = null;
  let step = "agents";
  let recheck = 0;
  let first = 0;
  let choice = "find";

  const app = () => $("#app");
  const since = new Map(); // agent id -> when it was first seen checking
  const agents = () => [...state.agents.values()].sort((a, b) => rank(a) - rank(b));
  const readyOnes = () => agents().filter((agent) => READY.has(agent.status) && !unknown(agent));

  /** One agent as a row: its face, what it is, its state, and the one step that is left. */
  function agentRow(agent) {
    const ready = READY.has(agent.status);
    let action = null;
    if (unknown(agent)) action = el("span", { class: "welcome-state", text: "Installed" });
    else if (ready) action = el("span", { class: "welcome-ok" }, icon("check", 13), "Ready");
    else if (agent.status === "sign-in" && agent.signIn)
      action = el("button", { type: "button", class: "btn btn-you", text: agent.signingIn ? "Waiting for your yes" : "Sign in", onclick: () => signIn(agent.id) });
    else if (agent.status === "missing" && agent.get?.here)
      // The downloaded app fetches this one itself: one press, and how far it is.
      action = el("button", { type: "button", class: "btn btn-you", disabled: agent.installing ? "" : null, text: agent.installing ? `Getting it${agent.got ? ` · ${agent.got}%` : "…"}` : `Get ${agent.name}`, onclick: () => install(agent.id) });
    else if (agent.status === "missing" && agent.get)
      action = el("button", { type: "button", class: "btn", text: agent.installing ? "Installing" : "Install", title: agent.get.line, onclick: () => install(agent.id) });
    else action = el("span", { class: "welcome-state", text: STATE_WORDS[agent.status] || agent.status || "" });
    const why =
      agent.status === "sign-in" && agent.signIn
        ? agent.signingIn
          ? "A Terminal window is open. Say yes in the browser, then come back here."
          : `${agent.about || ""} Sign in once with your own account.`.trim()
        : agent.status === "missing"
          ? agent.get?.here
            ? agent.installing
              ? "Fetching its program from its maker. This takes a minute or two."
              : agent.getFailed || `${agent.about || ""} One click fetches its program from ${agent.get.by || "its maker"}. Then you sign in.`.trim()
            : agent.get
            ? `Its program is not on this Mac yet. One click runs ${agent.get.by ? `${agent.get.by}'s` : "its"} own installer in a Terminal window.`
            : /^Could not find the program/.test(agent.detail || "Could not find the program")
              ? "Its program is not on this Mac. Add it later, any time."
              : agent.detail
          : agent.status === "off"
            ? agent.detail || "It is not running right now."
            : unknown(agent)
              ? `${agent.about || ""} Its program does not say here whether it is signed in. Ask it something to find out.`.trim()
              : agent.about || "";
    return el(
      "div",
      { class: "welcome-agent", "data-agent": agent.id, "data-state": unknown(agent) ? "installed" : ready ? "ready" : agent.status },
      mark(agent.id, !ready),
      el("div", { class: "welcome-agent-text" }, el("b", { text: agent.name }), el("span", { text: why })),
      action,
    );
  }

  const dots = () =>
    el(
      "ol",
      { class: "welcome-steps", "aria-label": "Steps" },
      ...STEPS.map((name, at) => el("li", { class: name === step ? "is-now" : STEPS.indexOf(step) > at ? "is-done" : "", "aria-current": name === step ? "step" : null }, el("i"), ["Agents", "Parts", "Look", "Project"][at])),
    );

  const foot = (go, more) => el("div", { class: "welcome-foot" }, more || el("span"), go);

  function agentsStep() {
    const ready = readyOnes();
    const installed = !ready.length && agents().some(unknown);
    const go = el("button", {
      type: "button",
      class: "btn btn-you welcome-go",
      text: ready.length ? (ready.length === 1 ? `Continue with ${ready[0].name}` : `Continue with ${ready.length} agents`) : installed ? "Continue with an installed agent" : "Continue",
      disabled: ready.length || installed ? null : "",
      onclick: () => show("parts"),
    });
    // With nobody ready both ways on are there: look again, or go on without.
    const again = el("button", { type: "button", class: "welcome-skip welcome-again", text: "Check again", onclick: () => void checkAll(true) });
    const skip = ready.length ? again : el("span", { class: "welcome-ways" }, again, el("button", { type: "button", class: "welcome-skip welcome-without", text: "Go on without an agent", onclick: () => show("parts") }));
    return [
      el("h1", { id: "welcome-title", text: "Connect one agent" }),
      el("p", { class: "welcome-lede", text: "abracadabra works with the AI programs you already pay for, each on your own sign-in. One is enough to start." }),
      el("div", { class: "welcome-list", id: "welcome-agents" }, ...agents().map(agentRow)),
      foot(go, skip),
    ];
  }

  function partsStep() {
    return [
      el("h1", { id: "welcome-title", text: "Pick your parts" }),
      el("p", { class: "welcome-lede", text: "Chats, your agents and the shared memory are always on. Everything else is a switch. Pick now, or later in Settings." }),
      parts.list("welcome-pick"),
      foot(
        el("button", { type: "button", class: "btn btn-you welcome-go", text: "Continue", onclick: () => show("look") }),
        el("button", { type: "button", class: "welcome-skip", text: "Back", onclick: () => show("agents") }),
      ),
    ];
  }

  function lookStep() {
    const { tiles, photo, theme } = look(() => step === "look" && draw());
    return [
      el("h1", { id: "welcome-title", text: "Make it yours" }),
      el("p", { class: "welcome-lede", text: "Pick what you want to look at all day. More to play with in Settings, under Wallpaper." }),
      tiles,
      el("div", { class: "welcome-look" }, photo, theme),
      foot(
        el("button", { type: "button", class: "btn btn-you welcome-go", text: "Continue", onclick: () => show("project") }),
        el("button", { type: "button", class: "welcome-skip", text: "Back", onclick: () => show("parts") }),
      ),
    ];
  }

  function projectStep() {
    const pick = (value) => {
      choice = value;
      show("project");
    };
    const option = (value, title, about, glyph) =>
      el(
        "button",
        { type: "button", class: "welcome-choice", role: "radio", "aria-checked": String(choice === value), onclick: () => pick(value) },
        icon(glyph, 18),
        el("span", {}, el("b", { text: title }), el("small", { text: about })),
      );
    return [
      el("h1", { id: "welcome-title", text: "Where is your work?" }),
      el("p", { class: "welcome-lede", text: "A project is a folder your agents work in. They ask before they change a file there." }),
      el(
        "div",
        { class: "welcome-choices", role: "radiogroup", "aria-label": "How to start" },
        option("find", "Find my projects", "Look in Documents and my code folders for projects, and let me tick the ones I want.", "folder"),
        option("chat", "Just chat for now", "Start in the project General. What agents make there goes into a folder of the app's own. Add yours any time.", "chat"),
      ),
      foot(
        el("button", { type: "button", class: "btn btn-you welcome-go", text: choice === "find" ? "Find my projects" : "Start", onclick: () => void finish() }),
        el("button", { type: "button", class: "welcome-skip", text: "Back", onclick: () => show("look") }),
      ),
    ];
  }

  function draw() {
    if (!root) return;
    root.dataset.step = step;
    const body = step === "agents" ? agentsStep() : step === "parts" ? partsStep() : step === "look" ? lookStep() : projectStep();
    const card = el(
      "div",
      { class: "welcome-card" },
      el(
        "div",
        { class: "welcome-brand" },
        (state.name || "abracadabra") === "abracadabra" ? null : el("span", { class: "welcome-mark", "aria-hidden": "true" }),
        el("strong", { class: (state.name || "abracadabra") === "abracadabra" ? "wordmark" : "", text: state.name || "abracadabra" }),
        dots(),
      ),
      ...body,
    );
    // The strip at the top stays empty: in the Mac app the window's three buttons sit there, and a press on
    // it moves the window (the page's own handler listens for presses on .welcome-drag).
    root.replaceChildren(el("div", { class: "welcome-drag", "aria-hidden": "true" }), card);
  }

  function show(name) {
    step = name;
    draw();
    root?.querySelector(".welcome-go")?.focus({ preventScroll: true });
  }

  /** Ask every agent that is not ready to look again: a program installed or signed in meanwhile turns ready by itself. */
  async function checkAll(loud = false) {
    for (const agent of agents()) {
      if (READY.has(agent.status) && !(loud && unknown(agent))) continue;
      // One that is being checked is left to it, unless its news never came.
      if (agent.status === "checking") {
        if (!since.has(agent.id)) since.set(agent.id, Date.now());
        if (!loud && Date.now() - since.get(agent.id) < TOO_LONG) continue;
      }
      since.delete(agent.id);
      const fresh = await api(`/api/agents/${encodeURIComponent(agent.id)}/check`, {}).catch(() => null);
      if (fresh?.id) state.agents.set(fresh.id, fresh);
    }
    if (step === "agents") draw();
    if (loud && !readyOnes().length) flash("No agent is ready yet. Sign in to one, or install one, then check again.");
  }

  async function finish() {
    try {
      parts.take(await api("/api/welcome", {}));
    } catch (err) {
      return flash(err.message);
    }
    close();
    onDone(choice);
  }

  function open() {
    if (root) return;
    root = el("div", { id: "welcome", class: "welcome", role: "dialog", "aria-modal": "true", "aria-labelledby": "welcome-title" });
    document.body.append(root);
    document.body.classList.add("is-welcoming"); // the workspace behind is not drawn until the welcome is over
    app().inert = true;
    step = "agents";
    draw();
    // While the first step is open, look again now and then, and when the window comes back to the front.
    // (The first look comes soon: by then every check has its answer, or it is asked for again.)
    void checkAll();
    first = setTimeout(() => step === "agents" && void checkAll(), TOO_LONG + 1000);
    recheck = setInterval(() => step === "agents" && !document.hidden && void checkAll(), 20_000);
    window.addEventListener("focus", onFocus);
  }
  const onFocus = () => step === "agents" && void checkAll();

  function close() {
    clearInterval(recheck);
    clearTimeout(first);
    window.removeEventListener("focus", onFocus);
    root?.remove();
    root = null;
    document.body.classList.remove("is-welcoming");
    app().inert = false;
  }

  return {
    open,
    close,
    get isOpen() {
      return Boolean(root);
    },
    /** An agent's state changed, or a part was switched somewhere: draw the step again. */
    refresh() {
      if (root && step === "agents") draw();
    },
  };
}
