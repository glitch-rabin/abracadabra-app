// What a program this app starts gets to know of the shell the app was started in.
//
// Someone who starts the app from a Terminal has things in that shell that are nobody else's business: a cloud
// key, a database address, another tool's token. An agent runs commands and can print what it finds, so it gets the
// Mac's own basics and nothing else by itself:
// - what every program on a Mac needs (where home is, where programs are, which language)
// - how this Mac reaches the network, where that is set by hand (a proxy, a certificate): without it no agent
//   behind a company's proxy reaches its own service
// - where that one program keeps its own folder, when that was moved
// Anything more is a choice: "passEnv": ["NAME"] on an agent in the config hands that agent the setting by its name
// (docs/config.md). What the config itself gives an agent ("env") is handed over as it always was. The settings of this
// app itself are never a child's: they say where your data and your keys are.
import { IN_CHECK, isSetting } from "./setup.mjs";

const BASICS = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM", "__CF_USER_TEXT_ENCODING",
  // The way to the Mac's own key agent, for git over ssh. It is an address, not a key, and any program of yours can
  // ask the Mac for it: leaving it out would only break agents that push.
  "SSH_AUTH_SOCK",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME",
  IN_CHECK, // there only while the app's own checks run
]);
const NETWORK = new Set(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA", "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"]);
/** Where a known program keeps its own things, when you moved it. */
const HOMES = { codex: ["CODEX_HOME"], hermes: ["HERMES_HOME", "HERMES_MANAGED_DIR"], higgsfield: ["HIGGSFIELD_WORKSPACE_ID"] };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The environment a child starts from. `program`: which known program it is ("codex"), if any. `more`: names that
 * were asked for in the config.
 */
export function childEnv({ program = "", more = [], from = process.env } = {}) {
  const wanted = new Set([...(HOMES[program] || []), ...(Array.isArray(more) ? more : []).map(String).filter((name) => NAME.test(name) && !isSetting(name))]);
  const out = {};
  for (const [name, value] of Object.entries(from)) {
    if (BASICS.has(name) || name.startsWith("LC_") || NETWORK.has(name.toUpperCase()) || wanted.has(name)) out[name] = value;
  }
  return out;
}
