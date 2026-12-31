// What the app starts from when nobody wrote a config file: the agents it knows how to drive, each on its own
// program and its own sign-in. Nothing here belongs to one person: no key, no folder, no picked model.
// An agent whose program is not on this machine shows as "not installed" with the one step that gets it.
// To change the list, write config.json in your data folder (see server/setup.mjs and docs/config.md).

/** A fresh copy of what the app comes with. */
export function defaultConfig() {
  return {
    name: "abracadabra",
    you: "You",
    port: 4700,
    // How many hand-offs between agents may follow one ask, so a loop cannot burn your usage.
    maxHops: 3,
    // How many earlier messages an agent that starts fresh in a chat reads back.
    historyLimit: 30,
    // Who the server answers: only the person whose account runs it. The app opens through a link that person's own
    // programs make ("open": every program and every account on this machine may read, as it was before).
    localAccess: "owner",
    // A page an agent made loads nothing from the internet until you allow that page ("always": every page may).
    pagesFromInternet: "ask",
    // A paired phone may chat and answer what an agent asks; the rest is done on the Mac ("wide": a phone may
    // do nearly everything the page can).
    phone: "narrow",
    // The Studio asks before every job that spends credits. To let it make a set amount per day without a card,
    // give "studio": { "withoutAskingPerDay": { "kie": 0, "higgsfield": 0 } } your own numbers in config.json.
    agents: [
      {
        id: "claude",
        name: "Claude",
        color: "#FF5A1F",
        kind: "acp",
        command: "node_modules/.bin/claude-agent-acp",
        signIn: "claude auth login",
        signInCheck: { command: "claude auth status", ok: '"loggedIn":\\s*true' },
        permissions: "ask",
        about: "Claude Code, on your Claude sign-in.",
        modes: { ask: "default", edit: "acceptEdits" },
        effort: "medium",
      },
      {
        id: "codex",
        name: "Codex",
        color: "#19B35B",
        kind: "acp",
        command: "node_modules/.bin/codex-acp",
        env: { CODEX_PATH: "node_modules/.bin/codex", CODEX_CONFIG: '{"model_reasoning_effort":"low"}' },
        signIn: "codex login",
        signInCheck: { command: "node_modules/.bin/codex login status", ok: "Logged in", fail: "Not logged in" },
        permissions: "ask",
        about: "Codex CLI, on your ChatGPT sign-in. Works in the project folder and asks before it goes online.",
        modes: { ask: "read-only", edit: "workspace-write" },
        effort: "low",
      },
      {
        id: "grok",
        name: "Grok",
        color: "#000000",
        kind: "acp",
        command: "grok",
        args: ["agent", "stdio"],
        signIn: "grok login",
        signInCheck: { command: "grok models", fail: "not authenticated" },
        permissions: "ask",
        about: "Grok CLI, on your Grok sign-in.",
        effort: "medium",
      },
      {
        id: "antigravity",
        name: "Antigravity",
        color: "#0FA3B1",
        kind: "acp",
        command: "agy",
        args: ["acp"],
        signIn: "agy acp --login",
        signInCheck: { command: "agy models", fail: "Please sign in" },
        permissions: "ask",
        modes: { ask: "default", edit: "accept-edits" },
        about: "Google's agent (Antigravity CLI), on your Google sign-in. Answers with Gemini models.",
      },
      {
        id: "hermes",
        name: "Hermes",
        color: "#7A3EF0",
        kind: "acp",
        command: "hermes",
        args: ["acp"],
        setUp: "hermes setup",
        permissions: "ask",
        about: "Hermes agent on this machine, on its own model.",
        modes: { ask: "default", edit: "accept_edits" },
      },
      {
        id: "local",
        name: "Local",
        color: "#FF4FA3",
        kind: "openai",
        baseUrl: "http://localhost:11434/v1",
        pictures: true,
        body: { reasoning_effort: "none" },
        about: "A model on this machine, through Ollama. Free and private.",
      },
    ],
  };
}
