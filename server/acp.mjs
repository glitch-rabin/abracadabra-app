// A small client for the Agent Client Protocol (ACP v1).
// The agent program (Claude Code, Codex, Grok, Hermes...) runs as a child
// process. We talk JSON-RPC 2.0 with it, one JSON message per line, over its
// stdin and stdout. Spec: https://agentclientprotocol.com
import { spawn } from "node:child_process";
import fs from "node:fs";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export class AcpError extends Error {
  constructor(error = {}) {
    const data = error.data;
    const detail = typeof data === "string" ? data : data?.details || data?.message || "";
    super([error.message, detail].filter(Boolean).join(": ") || "The agent program returned an error");
    this.code = error.code;
    this.data = data;
  }

  // -32000 is the protocol's "authentication required" code.
  get needsSignIn() {
    return this.code === -32000 || /not logged in|log ?in required|please (run )?\/?login|authenticat|unauthori[sz]ed/i.test(this.message);
  }
}

export class AcpAgent {
  #child = null;
  #nextId = 1;
  #pending = new Map();
  #turns = new Map();
  #buffer = "";

  constructor({ command, args = [], env, cwd, onLog = () => {} }) {
    Object.assign(this, { command, args, env, cwd, onLog });
    this.alive = false;
    this.info = null;
  }

  /** Start the program and shake hands. Costs no model usage. */
  async start() {
    if (this.alive) return this.info;
    const child = spawn(this.command, this.args, { env: this.env, cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"] });
    this.#child = child;
    this.alive = true;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#read(chunk));
    child.stderr.on("data", (chunk) => this.onLog(chunk));
    child.stderr.once("close", () => this.onLog(null)); // nothing more comes: its last words are kept without a line end too
    child.stdin.on("error", () => {});
    child.once("error", (err) => this.#stopped(err));
    child.once("exit", (code, signal) => this.#stopped(new Error(`The agent program stopped (${signal || `exit code ${code}`})`)));
    try {
      this.info = await this.request(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: "abracadabra", title: "abracadabra", version: VERSION }, // what an agent program is told it is talking to
        },
        60_000,
      );
    } catch (err) {
      this.stop();
      throw err;
    }
    return this.info;
  }

  stop() {
    if (this.#child && this.alive) this.#child.kill("SIGTERM");
  }

  request(method, params, timeoutMs = 0) {
    if (!this.alive) return Promise.reject(new Error("The agent program is not running"));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
            this.#pending.delete(id);
            reject(new Error(`No answer to "${method}" after ${Math.round(timeoutMs / 1000)} s`));
          }, timeoutMs)
        : null;
      this.#pending.set(id, { resolve, reject, timer });
      this.#write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method, params) {
    if (this.alive) this.#write({ jsonrpc: "2.0", method, params });
  }

  /**
   * Run one turn. `handlers.onUpdate(update)` receives streamed updates and
   * `handlers.onPermission(params)` must resolve to an option id (or null).
   * `pictures` ride along after the text, as { type, data } with the data in base64.
   */
  async prompt(sessionId, text, handlers = {}, pictures = []) {
    this.#turns.set(sessionId, handlers);
    try {
      const images = pictures.map((picture) => ({ type: "image", mimeType: picture.type, data: picture.data }));
      return await this.request("session/prompt", { sessionId, prompt: [{ type: "text", text }, ...images] });
    } finally {
      this.#turns.delete(sessionId);
    }
  }

  #write(message) {
    this.#child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  #read(chunk) {
    this.#buffer += chunk;
    let newline;
    while ((newline = this.#buffer.indexOf("\n")) >= 0) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (!line.startsWith("{")) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      this.#handle(message);
    }
  }

  #handle(message) {
    if (typeof message.method === "string") {
      if (message.id === undefined || message.id === null) this.#notification(message);
      else void this.#agentRequest(message);
      return;
    }
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new AcpError(message.error));
    else pending.resolve(message.result ?? {});
  }

  #notification({ method, params }) {
    if (method !== "session/update") return;
    try {
      this.onUpdate?.(params?.sessionId, params?.update || {}); // whoever keeps count of a session, in an answer or not
      const turn = this.#turns.get(params?.sessionId);
      if (turn) turn.onUpdate?.(params.update || {});
      // Said outside an answer, such as the list of commands a program sends when a session opens.
      else this.onStray?.(params?.sessionId, params.update || {});
    } catch (err) {
      this.onLog(`update handler failed: ${err?.stack || err}\n`);
    }
  }

  async #agentRequest({ id, method, params }) {
    try {
      if (method === "session/request_permission") {
        const turn = this.#turns.get(params?.sessionId);
        // A question with no answer open: Claude's helpers that work on after its answer, or Claude when it carries on
        // by itself. Whoever looks after that session's chat answers it; with nobody, it gets a no, as before.
        const optionId = turn?.onPermission ? await turn.onPermission(params) : this.onStrayAsk ? await this.onStrayAsk(params?.sessionId, params) : null;
        const outcome = optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" };
        this.#write({ jsonrpc: "2.0", id, result: { outcome } });
        return;
      }
      // We did not offer file or terminal access, so nothing else is expected.
      this.#write({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
    } catch (err) {
      this.#write({ jsonrpc: "2.0", id, error: { code: -32603, message: String(err?.message || err) } });
    }
  }

  #stopped(err) {
    if (!this.alive) return;
    this.alive = false;
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    this.#pending.clear();
    this.#turns.clear();
  }
}
