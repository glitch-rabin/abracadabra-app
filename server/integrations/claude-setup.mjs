// The Connect button, through Claude and without a Terminal window.
//
// Claude's own program (the one this app ships and runs your Claude chats with) can add a connector to its
// settings and sign in to it through the browser. This file asks it to, for the fixed vendor addresses in
// setup.mjs only:
//   claude mcp add --transport http --scope user <name> <address>     once, for every project
//   claude mcp login <name>                                           opens the sign-in in your browser
// The sign-in then lives in Claude's program, as it would after typing those lines yourself. This app keeps
// nothing of it, and binding the connector to a project stays a separate step (routes.mjs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { setupFor } from "./setup.mjs";
import { claudeSettings, claudeVendorEntry } from "../connectors.mjs";
import { ownModules } from "../agents.mjs";
import { childEnv } from "../child-env.mjs";

const fail = (message, status) => Object.assign(new Error(message), { safe: true, status });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Claude's program as this app ships it for this Mac, or "" when it is not there. */
export function claudeProgram() {
  // Where npm really put the app's packages: inside the code folder, or beside the app (see ownModules).
  const file = path.join(ownModules(root), "@anthropic-ai", `claude-agent-sdk-${process.platform}-${process.arch}`, "claude");
  return fs.existsSync(file) ? file : "";
}

// A spawned process is not proof that authentication started. Wait for exit,
// discarding stdout and stderr (both can contain login links or credentials).
const runIt = (program, args, options) => new Promise((resolve, reject) => {
  const child = spawn(program, args, { ...options, stdio: "ignore", killSignal: "SIGKILL" });
  child.once("error", reject);
  child.once("exit", code => code === 0 ? resolve() : reject(new Error("Claude exited.")));
});

const changed = () => fail("This connection changed. Check the existing Claude connector and rescan before trying again.", 409);

// Read Claude's actual registration before starting login. A successful
// "mcp get" by name alone can refer to another service or a local command.
function registered(name, env, cwd) {
  const home = env.HOME || homedir();
  if (env.ABRACADABRA_USER_HOME && path.resolve(home) !== path.resolve(env.ABRACADABRA_USER_HOME)) throw changed();
  let data;
  try {
    data = claudeSettings(home, env, true);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw changed();
  }
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.hasOwn(data.projects?.[cwd]?.mcpServers || {}, name)) throw changed();
  if (!Object.hasOwn(data.mcpServers || {}, name)) return false;
  if (!claudeVendorEntry(name, data.mcpServers[name])) throw changed();
  return true;
}

export function createClaudeSetup({ program = claudeProgram(), run = runIt, disabled = false, env = process.env } = {}) {
  const pending = new Set();
  // No app or project working directory. Local MCP entries must never take
  // precedence over the user-scoped connector confirmed in the sheet.
  const cwd = path.parse(root).root;
  // Claude gets the Mac's basics and where its settings are, and nothing else of the shell the app was started in.
  const its = childEnv({ from: env, more: ["CLAUDE_CONFIG_DIR"] });
  return async function connect(name, url, { onlyLogin = false } = {}) {
    if (typeof name !== "string" || typeof url !== "string" || setupFor(name)?.url !== url)
      throw fail("Unknown integration", 400);
    if (disabled) throw fail("Setup through Claude is disabled in this profile.", 503);
    if (!program) throw fail("Claude’s program was not found in this app. Check Claude under Agents, then try again.", 503);
    if (pending.has(name)) throw fail("Claude is already connecting this service. Finish that sign-in first.", 409);
    pending.add(name);
    try {
      if (registered(name, env, cwd) !== onlyLogin) throw changed();
      if (!onlyLogin) {
        try {
          await run(program, ["mcp", "add", "--transport", "http", "--scope", "user", name, url], { cwd, env: its, timeout: 15_000 });
        } catch {
          throw fail("Claude could not add this connector. Check Claude’s settings and rescan.", 502);
        }
        if (!registered(name, env, cwd)) throw changed();
      }
      try {
        await run(program, ["mcp", "login", name], { cwd, env: its, timeout: 75_000 });
      } catch {
        throw fail("Claude sign-in did not finish. Rescan and try signing in again.", 502);
      }
      return { ok: true };
    } finally { pending.delete(name); }
  };
}
