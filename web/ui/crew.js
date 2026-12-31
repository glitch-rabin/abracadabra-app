export const MODES = ["one", "compare", "swarm"];
export const MAX_WORKERS = 4;
export const MAX_EXTRA_SEATS = 12;
/** What a seat can be for. No role: it takes any work. */
export const ROLES = ["Builder", "Reviewer", "Research", "Writer", "Design"];
export const ready = (agent) => Boolean(agent) && ["ready", "working", "checking"].includes(agent.status);

/** Can anybody tell that this agent works? Its program said that it is signed in, or it worked here before. */
export const proven = (agent) => Boolean(agent) && (agent.checked !== "unknown" || Boolean(agent.met));

// One whose program says that it is signed in comes before one nobody can tell about.
const firstReady = (agents) => (agents.find((agent) => ready(agent) && agent.checked !== "unknown") || agents.find(ready) || agents[0])?.id || "";
const cloneMap = (obj) => Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, { ...v }]));
/** Extra seats, each a new object: { agent, model, effort, role, count }. */
const cloneSeats = (list) => (Array.isArray(list) ? list : []).filter((seat) => seat && seat.agent).map((seat) => ({ agent: seat.agent, model: seat.model || "", effort: seat.effort || "", role: seat.role || "", count: clampCount(seat.count === undefined ? 1 : seat.count) || 1 }));
/** A seat's name: the app for its own row, the app and the model for an extra seat (as server/seats.mjs names it). */
const extraKey = (agent, model) => `${agent}+${model || "auto"}`;

function inOrder(ids, agents) {
  const unique = [...new Set(ids || [])];
  const known = agents.map((a) => a.id);
  return [...known.filter((id) => unique.includes(id)), ...unique.filter((id) => !known.includes(id))];
}

function clampCount(value) {
  return Math.max(0, Math.min(MAX_WORKERS, Math.round(Number(value))));
}

function comboCount(combo, id) {
  const cfg = combo?.workerConfig?.[id];
  if (cfg && Number.isFinite(Number(cfg.count))) return clampCount(cfg.count);
  if (Array.isArray(combo?.workers)) return combo.workers.includes(id) ? 1 : 0;
  return 1;
}

/** Who answers in a chat, read from the server's view. A field the view lacks (an old server, a chat saved before
 * modes) comes from `kept` (what this page saved last), then from the old fields. Nothing is written here. */
export function crewOf(room = {}, agents = [], kept = {}) {
  const get = (key) => (room[key] !== undefined ? room[key] : kept[key]);
  const to = Array.isArray(room.to) ? room.to : [];
  const mode = MODES.includes(get("mode")) ? get("mode") : room.lead ? "swarm" : room.one ? "one" : "compare";
  const one = get("oneAgent") || (mode === "swarm" ? room.lead : to[0]) || firstReady(agents);
  const compare = inOrder(get("compare")?.length ? get("compare") : mode === "compare" && to.length ? to : [mode === "swarm" ? room.lead || one : one], agents);
  const lead = get("swarmLead") || room.lead || one;
  return {
    mode,
    one,
    compare,
    lead,
    combo: get("swarmCombo") || "",
    workerConfig: cloneMap(room.workerConfig || kept.workerConfig),
    workers: Array.isArray(room.workers) ? [...room.workers] : null,
    extra: cloneSeats(get("extraSeats")),
    picks: cloneMap(get("picks")),
    saved: { one: Boolean(get("oneAgent")), compare: Boolean(get("compare")?.length), swarm: Boolean(get("swarmLead")) },
  };
}

/** Only agents that can answer receive the message. */
export function recipients(crew, agents = []) {
  const ok = (id) => ready(agents.find((a) => a.id === id));
  if (crew.mode === "one") return ok(crew.one) ? [crew.one] : [];
  if (crew.mode === "compare") return crew.compare.filter(ok);
  return ok(crew.lead) ? [crew.lead] : [];
}

/** Each chat keeps its One pick, its Compare set and its Swarm setup, and switching back restores them. A mode
 * visited for the first time carries over (spec §5): One → Swarm: that agent leads, with the last workers. Compare →
 * Swarm: the first ticked agent leads, and the rest work ×1. Swarm → One: the lead. Compare → One: the first ticked
 * agent. Into Compare: the agent of the mode left. The modes left and entered count as saved from then on. */
export function switchMode(crew, next, agents = []) {
  if (!MODES.includes(next) || next === crew.mode) return crew;
  const out = { ...crew, mode: next, saved: { ...crew.saved, [crew.mode]: true, [next]: true } };
  if (!crew.saved[next]) {
    if (next === "one") out.one = crew.mode === "swarm" ? crew.lead : crew.compare[0];
    if (next === "compare") out.compare = [crew.mode === "swarm" ? crew.lead : crew.one];
    if (next === "swarm") {
      out.lead = crew.mode === "one" ? crew.one : crew.compare[0];
      if (crew.mode === "compare") out.workerConfig = Object.fromEntries(agents.filter((a) => a.id !== out.lead).map((a) => [a.id, { count: crew.compare.includes(a.id) ? 1 : 0 }]));
    }
  }
  return out;
}

export function pickOne(crew, id) {
  return { ...crew, one: id, saved: { ...crew.saved, one: true } };
}

export function tick(crew, id, agents = []) {
  if (crew.compare.includes(id)) {
    // One agent that can answer stays ticked: a not-ready one left in the set does not count.
    const others = crew.compare.filter((x) => x !== id);
    const answer = agents.length ? others.filter((x) => ready(agents.find((a) => a.id === x))) : others;
    if (!answer.length) return null;
    return { ...crew, compare: inOrder(crew.compare.filter((x) => x !== id), agents), saved: { ...crew.saved, compare: true } };
  }
  return { ...crew, compare: inOrder([...crew.compare, id], agents), saved: { ...crew.saved, compare: true } };
}

export function tickAll(crew, agents = []) {
  const all = agents.filter(ready).map((a) => a.id);
  return { ...crew, compare: all.length ? all : crew.compare, saved: { ...crew.saved, compare: true } };
}

export function workerCount(crew, id) {
  const cfg = crew.workerConfig?.[id];
  if (cfg && Number.isFinite(Number(cfg.count))) return clampCount(cfg.count);
  if (Array.isArray(crew.workers)) return crew.workers.includes(id) ? 1 : 0;
  return 1;
}

/** Who works, and how many of each at once: an app's own row and its extra seats together. The lead's own app
 * works too, on the extra seats you gave it. */
export function workersOf(crew, agents = []) {
  return agents
    .filter(ready)
    .map((a) => ({ id: a.id, count: (a.id === crew.lead ? 0 : workerCount(crew, a.id)) + (crew.extra || []).reduce((sum, seat) => sum + (seat.agent === a.id ? seat.count : 0), 0) }))
    .filter((w) => w.count > 0);
}

/** The rows of the Swarm's workers, in the apps' order: an app's own row (the lead has none), then its extra seats.
 * A row: { key, agent, base, model, effort, role, count }. An app that is not ready works ×0, and shows no extra seat. */
export function seatRows(crew, agents = []) {
  const rows = [];
  for (const agent of agents) {
    const ok = ready(agent);
    if (agent.id !== crew.lead) {
      const count = ok ? workerCount(crew, agent.id) : 0;
      const own = count ? crew.workerConfig?.[agent.id] || {} : {};
      rows.push({ key: agent.id, agent: agent.id, base: true, model: own.model || "", effort: own.effort || "", role: own.role || "", count });
    }
    if (!ok) continue;
    for (const seat of crew.extra || []) if (seat.agent === agent.id) rows.push({ key: extraKey(seat.agent, seat.model), agent: agent.id, base: false, model: seat.model || "", effort: seat.effort || "", role: seat.role || "", count: seat.count });
  }
  return rows;
}

const ownModel = (crew, agentId) => (agentId !== crew.lead && workerCount(crew, agentId) > 0 ? { on: true, model: crew.workerConfig?.[agentId]?.model || "" } : { on: false, model: "" });
const extraAt = (crew, key) => (crew.extra || []).findIndex((seat) => extraKey(seat.agent, seat.model) === key);

/** One more model at work. An app whose own row is off takes the model on that row. A model that already works
 * there is not added twice (`same`), and twelve extra seats are the most (`full`). Gives { crew, key }. */
export function addSeat(crew, agentId, model = "") {
  const own = ownModel(crew, agentId);
  if ((crew.extra || []).some((seat) => seat.agent === agentId && (seat.model || "") === model)) return { crew, key: extraKey(agentId, model), same: true };
  if (own.on && own.model === model) return { crew, key: agentId, same: true };
  const saved = { ...crew.saved, swarm: true };
  if (agentId !== crew.lead && !own.on) return { crew: { ...crew, combo: "", workerConfig: { ...cloneMap(crew.workerConfig), [agentId]: { count: 1, ...(model ? { model } : {}) } }, saved }, key: agentId };
  if ((crew.extra || []).length >= MAX_EXTRA_SEATS) return { crew, key: "", full: true };
  return { crew: { ...crew, combo: "", extra: [...cloneSeats(crew.extra), { agent: agentId, model, effort: "", role: "", count: 1 }], saved }, key: extraKey(agentId, model) };
}

/** How many of a seat work at once. An extra seat set to 0 is gone; an app's own row stays, at ×0. */
export function setSeatCount(crew, key, count) {
  const at = extraAt(crew, key);
  if (at < 0) return setWorkers(crew, key, count);
  const n = clampCount(Number.isFinite(Number(count)) ? count : 0);
  const extra = cloneSeats(crew.extra);
  if (n === 0) extra.splice(at, 1);
  else extra[at].count = n;
  return { ...crew, combo: "", extra, saved: { ...crew.saved, swarm: true } };
}

/** A click on a seat's dot: that many work at once, and a click on the only lit dot clears it. */
export function seatDotClick(crew, key, k) {
  const at = extraAt(crew, key);
  if (at < 0) return dotClick(crew, key, k);
  return setSeatCount(crew, key, crew.extra[at].count === 1 && k === 1 ? 0 : k);
}

/** A seat's model, effort and role (`patch` names what changes; an empty value clears it). Two seats of one app
 * never hold one model: then nothing changes, and this gives null. Gives { crew, key }: another model renames an
 * extra seat. */
export function setSeat(crew, key, patch = {}) {
  const at = extraAt(crew, key);
  const saved = { ...crew.saved, swarm: true };
  if (at < 0) {
    if (key.includes("+")) return null; // an extra seat that is gone
    if ("model" in patch && (crew.extra || []).some((seat) => seat.agent === key && (seat.model || "") === (patch.model || ""))) return null;
    const cur = { ...(crew.workerConfig?.[key] || {}), count: workerCount(crew, key) };
    for (const field of ["model", "effort", "role"]) {
      if (!(field in patch)) continue;
      if (patch[field]) cur[field] = patch[field];
      else delete cur[field];
    }
    return { crew: { ...crew, workerConfig: { ...cloneMap(crew.workerConfig), [key]: cur }, saved }, key };
  }
  const extra = cloneSeats(crew.extra);
  const seat = extra[at];
  if ("model" in patch && (patch.model || "") !== seat.model) {
    const model = patch.model || "";
    const own = ownModel(crew, seat.agent);
    if ((own.on && own.model === model) || extra.some((other, n) => n !== at && other.agent === seat.agent && other.model === model)) return null;
    seat.model = model;
  }
  if ("effort" in patch) seat.effort = patch.effort || "";
  if ("role" in patch) seat.role = patch.role || "";
  return { crew: { ...crew, extra, saved }, key: extraKey(seat.agent, seat.model) };
}

export function setWorkers(crew, id, count) {
  const n = clampCount(Number.isFinite(Number(count)) ? count : 0);
  const prev = crew.workerConfig?.[id] || {};
  const entry = n === 0 ? { count: 0 } : { ...prev, count: n };
  return { ...crew, combo: "", workerConfig: { ...cloneMap(crew.workerConfig), [id]: entry }, saved: { ...crew.saved, swarm: true } };
}

export function dotClick(crew, id, k) {
  const cur = workerCount(crew, id);
  return setWorkers(crew, id, cur === 1 && k === 1 ? 0 : k);
}

export function setLead(crew, id) {
  if (crew.lead === id) return crew;
  const old = crew.lead;
  const workerConfig = cloneMap(crew.workerConfig);
  if (old) {
    const prev = workerConfig[old];
    const had = prev && Number.isFinite(Number(prev.count)) ? clampCount(prev.count) : 0;
    // The old lead goes on working: on the extra seats you gave its app, else ×1 on its own row.
    const seated = (crew.extra || []).some((seat) => seat.agent === old);
    if (had <= 0) workerConfig[old] = seated ? { count: 0 } : { ...(prev || {}), count: 1 };
  }
  // The new lead leaves its own row. The extra seats of its app stay: its app works beside it there.
  workerConfig[id] = { count: 0 };
  return { ...crew, lead: id, combo: "", workerConfig, saved: { ...crew.saved, swarm: true } };
}

export function setOverride(crew, id, patch = {}) {
  const cur = { ...(crew.workerConfig?.[id] || {}), count: workerCount(crew, id) };
  if ("model" in patch) {
    if (patch.model) cur.model = patch.model;
    else delete cur.model;
  }
  if ("effort" in patch) {
    if (patch.effort) cur.effort = patch.effort;
    else delete cur.effort;
  }
  return { ...crew, workerConfig: { ...cloneMap(crew.workerConfig), [id]: cur }, saved: { ...crew.saved, swarm: true } };
}

export function applyCombo(crew, combo, agents = []) {
  const namedLead = combo.lead && ready(agents.find((a) => a.id === combo.lead)) ? combo.lead : "";
  const lead = namedLead || crew.lead;
  const workerConfig = {};
  for (const agent of agents) {
    if (agent.id === lead) continue;
    const count = comboCount(combo, agent.id);
    const raw = combo.workerConfig?.[agent.id] || {};
    workerConfig[agent.id] = count > 0 ? { ...(raw.model ? { model: raw.model } : {}), ...(raw.effort ? { effort: raw.effort } : {}), count } : { count: 0 };
  }
  const here = new Set(agents.map((agent) => agent.id));
  return { ...crew, lead, combo: combo.id || "", workerConfig, workers: null, extra: cloneSeats(combo.extraSeats).filter((seat) => here.has(seat.agent)), saved: { ...crew.saved, swarm: true } };
}

/** Extra seats as one line each, in one order: two lists of seats that say the same give the same lines. */
const seatLines = (list, here) => cloneSeats(list).filter((seat) => !here || here.has(seat.agent)).map((seat) => [seat.agent, seat.model, seat.effort, seat.role, seat.count].join("\u0000")).sort();

export function comboOf(crew, combos = [], agents = []) {
  if (!crew.combo) return null;
  if (!ready(agents.find((a) => a.id === crew.lead))) return null;
  const combo = combos.find((c) => c.id === crew.combo);
  if (!combo) return null;
  if (combo.lead && combo.lead !== crew.lead) return null;
  for (const agent of agents) {
    if (agent.id === crew.lead || !ready(agent)) continue;
    if (comboCount(combo, agent.id) !== workerCount(crew, agent.id)) return null;
  }
  const here = new Set(agents.map((agent) => agent.id));
  if (seatLines(combo.extraSeats, here).join("\n") !== seatLines(crew.extra, here).join("\n")) return null;
  return combo;
}

export function setPick(crew, id, patch = {}) {
  const cur = { ...(crew.picks?.[id] || {}) };
  if ("model" in patch) {
    if (patch.model) cur.model = patch.model;
    else delete cur.model;
  }
  if ("effort" in patch) {
    if (patch.effort) cur.effort = patch.effort;
    else delete cur.effort;
  }
  // A program's own switches (Claude's Ultracode and Fast, Codex's Fast mode), for this chat. An empty value takes one
  // back: the chat follows the agent's own again. A new object, so the crews this one came from stay as they were.
  if (patch.settings && typeof patch.settings === "object") {
    const settings = { ...(cur.settings || {}) };
    for (const [key, value] of Object.entries(patch.settings)) {
      if (value) settings[key] = String(value);
      else delete settings[key];
    }
    if (Object.keys(settings).length) cur.settings = settings;
    else delete cur.settings;
  }
  const picks = cloneMap(crew.picks);
  if (Object.keys(cur).length) picks[id] = cur;
  else delete picks[id];
  return { ...crew, picks };
}

/** The body that saves a crew: the new fields of the setups this chat has (or the one in use), the old fields
 * saying the same (an older server reads only those), and a count for every agent but the lead. */
export function bodyOf(crew, agents = []) {
  const has = (mode) => crew.saved[mode] || crew.mode === mode;
  const workerConfig = Object.fromEntries(agents.filter((a) => a.id !== crew.lead).map((a) => [a.id, { ...crew.workerConfig[a.id], count: workerCount(crew, a.id) }]));
  return {
    mode: crew.mode,
    ...(has("one") ? { oneAgent: crew.one } : {}),
    ...(has("compare") ? { compare: crew.compare } : {}),
    ...(has("swarm") ? { swarmLead: crew.lead, swarmCombo: crew.combo } : {}),
    picks: crew.picks,
    workerConfig,
    workers: null,
    extraSeats: cloneSeats(crew.extra),
    one: crew.mode !== "compare",
    lead: crew.mode === "swarm" ? crew.lead : "",
    to: crew.mode === "one" ? [crew.one] : crew.mode === "compare" ? crew.compare : [crew.lead],
  };
}

export function lastOf(crew) {
  return {
    mode: crew.mode,
    one: crew.one,
    compare: [...(crew.compare || [])],
    lead: crew.lead,
    combo: crew.combo || "",
    workerConfig: cloneMap(crew.workerConfig),
    extra: cloneSeats(crew.extra),
    picks: cloneMap(crew.picks),
  };
}

export function newCrew(last, saved = {}, agents = []) {
  const first = firstReady(agents);
  if (last && MODES.includes(last.mode)) {
    return {
      mode: last.mode,
      one: last.one || first,
      compare: inOrder(last.compare?.length ? last.compare : first ? [first] : [], agents),
      lead: last.lead || first,
      combo: last.combo || "",
      workerConfig: cloneMap(last.workerConfig),
      workers: null,
      extra: cloneSeats(last.extra),
      picks: cloneMap(last.picks),
      saved: { one: true, compare: true, swarm: true },
    };
  }
  const mode = saved?.one === false ? "compare" : "one";
  const workerConfig =
    saved?.swarmConfig && typeof saved.swarmConfig === "object"
      ? cloneMap(saved.swarmConfig)
      : Array.isArray(saved?.swarmWorkers)
        ? Object.fromEntries(agents.filter((a) => a.id !== first).map((a) => [a.id, { count: saved.swarmWorkers.includes(a.id) ? 1 : 0 }]))
        : {};
  return {
    mode,
    one: first,
    compare: first ? [first] : [],
    lead: first,
    combo: "",
    workerConfig,
    workers: null,
    extra: [],
    picks: {},
    saved: { one: true, compare: true, swarm: true },
  };
}
