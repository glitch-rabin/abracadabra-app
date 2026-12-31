import { catalog } from "../../web/ui/tool-catalog.js";
import { privateStore } from "./service.mjs";

// These IDs are agent bindings, separate from direct reporting credentials.
// Native IDs match Studio exactly, including each additional Kie account.
const tools = [
  "agent-fal", "flora", "magnific", "agent-runway",
  "photoroom", "recraft", "agent-topaz", "agent-elevenlabs",
];
const brands = new Map(catalog.map(({id, name, asset}) => [id, { name, asset }]));
const desktop = source => source.kind === "kie" || source.kind === "higgsfield";
const custom = /^custom-([a-f0-9]{24})$/;
const states = new Map([
  ["ready", "Ready in Studio"], ["key", "Add an API key"], ["refused", "Replace the API key"],
  ["missing", "Install Higgsfield"], ["old", "Update Higgsfield"], ["sign-in", "Sign in to Higgsfield"],
  ["trouble", "Check Higgsfield in Studio"],
]);
const unavailable = "This Studio provider is unavailable. Reconnect it or choose another provider.";
const changed = "The agent connection changed. Select the Studio provider again to confirm.";
const caption = text => String(text || "").replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 180);
function fail(message, status = 400) {
  throw Object.assign(new Error(message), { safe: true, status });
}

async function nativeOption(source) {
  let state;
  try { state = await source.state(); } catch { /* Never expose a provider error or credential. */ }
  const brand = brands.get(source.kind);
  return {
    id: source.id, kind: "native", tool: source.kind, name: caption(source.name) || brand.name, asset: brand.asset,
    state: states.has(state) ? state : "unknown",
    ready: state === "ready", detail: states.get(state) || "Check account access in Studio",
  };
}

function agentOptions(routes) {
  const byTool = new Map(routes.filter(r => r.kind === "agent").map(r => [r.id, r]));
  // Never offer an integration whose setup form this installation cannot open.
  const options = tools.filter(id => byTool.has(id)).map(id => {
    const route = byTool.get(id);
    const ready = route?.connected === true;
    const detail = ready ? caption(route.label) : route?.options?.length ? "Bind an agent" : "Set up an MCP connector";
    return { id, ...brands.get(id.replace(/^agent-/, "")), kind: "agent", ready, detail, tool: id };
  });
  // Each (server, agent) pair can be selected without modifying the general
  // Custom binding or giving this connector to any other agent.
  for (const { id, label } of byTool.get("custom")?.options || []) {
    if (!custom.test("custom-" + id)) continue;
    options.push({ id: "custom-" + id, name: caption(label), asset: "", kind: "custom",
      ready: true, detail: "Via agent", tool: "custom" });
  }
  return options;
}

function brief({ kind, prompt, shape }, server) {
  if (!["picture", "video", "sound"].includes(kind)) fail("Choose a picture, video or sound.");
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 100000 || prompt.includes("\0"))
    fail("Enter a Studio prompt of up to 100,000 characters.");
  if (shape != null && !["", "4:5", "1:1", "9:16", "16:9"].includes(shape)) fail("Choose a supported aspect ratio.");
  return [
    "Prepare a Studio " + kind + " using only the “" + server + "” MCP connector." + (shape ? " Aspect ratio " + shape + "." : ""),
    "Check account access and supported actions in read-only mode. If unavailable, stop and tell me what is missing.",
    "Show the proposed settings and estimated cost, including credits. Ask for my approval before spending anything, uploading files, generating media or making changes.",
    "",
    "Creative brief",
    prompt.trim(),
  ].join("\n");
}

export function createStudioRouting({ home, routes, studio }) {
  const store = privateStore(home);
  const key = project => project.id + "|studio|provider";

  // Resolve by opaque identity on the server. Never infer the agent or the
  // connector name from a display label or a value sent by the page.
  function resolve(project, id) {
    const pair = custom.exec(id)?.[1];
    if (!pair && !tools.includes(id)) fail("Choose a Studio agent provider.");
    const current = routes.resolve(project, pair ? "custom" : id, pair);
    if (!current?.agent || !current.id || (pair && pair !== current.id) || !/^[a-z0-9_.:-]{1,96}$/i.test(current.server || ""))
      fail(unavailable, 409);
    return current;
  }

  async function list(project) {
    const options = await Promise.all(studio.listed().filter(desktop).map(nativeOption));
    options.push(...agentOptions(routes.list(project)));
    const saved = store.get(key(project));
    const selected = saved?.id || "";
    const view = { selected, options };
    if (!selected) return view;
    const match = options.find(o => o.id === selected);
    if (!match) view.problem = custom.test(selected)
      ? "This connector is unavailable. Check its agent on this Mac or choose another provider."
      : unavailable;
    else if (!match.ready) view.problem = match.kind === "native"
      ? match.name + " · " + match.detail
      : match.name + " is unavailable. " + match.detail + " to prepare a draft.";
    else if (match.kind === "agent") {
      const binding = routes.resolve(project, selected);
      if (binding?.id !== saved.connector) view.problem = changed;
      else match.agent = binding.agent;
    }
    return view;
  }

  async function act(project, body = {}) {
    const { id, action } = body || {};
    if (typeof id !== "string" || id.length > 120) fail("Choose a Studio provider.");
    const scope = key(project);
    if (action === "select") {
      let choice = null;
      if (id) {
        if (studio.listed().some(source => desktop(source) && source.id === id)) choice = { id };
        else choice = { id, connector: resolve(project, id).id };
      }
      store.set(scope, choice);
      return list(project);
    }
    if (action !== "draft") fail("Unknown Studio routing action.");
    const saved = store.get(scope);
    if (!id || id !== saved?.id || !saved.connector) fail("Select an agent provider in this project first.", 409);
    const current = resolve(project, id);
    if (current.id !== saved.connector) fail(changed, 409);
    return { agent: current.agent, text: brief(body, current.server) };
  }

  return { list, act };
}
