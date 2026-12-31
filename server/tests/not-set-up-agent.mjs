// A stand-in for an agent program that is on this Mac and was never set up. It starts, and answers its first real
// request with "Internal error", as Hermes does then. It costs nothing and never goes online.
//   STARTS   a file: every start of the program adds a line to it: which agent, and when
//   SET_UP   a file: once it is there, the program works
//   SLOW     how long its "Internal error" takes for each session after the first, in ms
//   DIES     "1": without that file it ends at its start instead
import fs from "node:fs";
import readline from "node:readline";

fs.appendFileSync(process.env.STARTS, `${process.argv[2] || "agent"} ${Date.now()}\n`);
// Like the real one: what it was set up with is read once, when it starts.
const works = fs.existsSync(process.env.SET_UP);
if (!works && process.env.DIES === "1") process.exit(3);
const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
let sessions = 0;
let refused = 0;

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize") return say({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (!works || fs.existsSync(`${process.env.SET_UP}.broken`)) return void setTimeout(() => say({ id, error: { code: -32603, message: "Internal error" } }), refused++ * Number(process.env.SLOW || 0));
  if (method === "session/new") return say({ id, result: { sessionId: `s${++sessions}` } });
  if (method === "session/prompt") {
    say({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Here I am." } } } });
    return say({ id, result: { stopReason: "end_turn" } });
  }
  return say({ id, error: { code: -32601, message: "Method not found" } });
});
