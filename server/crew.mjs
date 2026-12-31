export const MODES = new Set(["one", "compare", "swarm"]);

/** A chat's mode: its own, or for a chat saved before modes, the one its old fields say. */
export const modeOf = (room) => (MODES.has(room.mode) ? room.mode : room.lead ? "swarm" : room.one ? "one" : "compare");

/** A switch's name and value as programs have them ("ultracode", "fast-mode", "on"): short and plain. */
const PLAIN = /^[A-Za-z0-9][\w.-]{0,39}$/;

/** A chat's own switches for one agent: up to eight, plain names and values. Null when none is left. */
function cleanSwitches(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const kept = Object.entries(raw).filter(([key, value]) => PLAIN.test(key) && typeof value === "string" && PLAIN.test(value)).slice(0, 8);
  return kept.length ? Object.fromEntries(kept) : null;
}

/** Keep only valid per-agent model/effort/switch picks for known agents. */
export function cleanPicks(raw, known) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!known.has(id) || !entry || typeof entry !== "object") continue;
    const model = typeof entry.model === "string" ? entry.model.trim().slice(0, 120) : "";
    const effort = typeof entry.effort === "string" ? entry.effort.trim().slice(0, 40).toLowerCase() : "";
    const settings = cleanSwitches(entry.settings);
    if (model || effort || settings) out[id] = { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(settings ? { settings } : {}) };
  }
  return out;
}

/** What to store for a chat. `after` is the chat with the old fields of this request applied. A body with `mode`
 * (the new page) sets the new fields and writes the old ones to match; a body without it (an older page, a check)
 * moves the mode with the old fields and keeps that mode's setup from them. */
export function crewPatch(after, body, known) {
  const ok = (id) => typeof id === "string" && known.has(id);
  const out = {};
  if (body.picks !== undefined) out.picks = cleanPicks(body.picks, known);
  if (MODES.has(body.mode)) {
    out.mode = body.mode;
    if (ok(body.oneAgent)) out.oneAgent = body.oneAgent;
    if (Array.isArray(body.compare) && body.compare.some(ok)) out.compare = [...known].filter((id) => body.compare.includes(id)); // config order
    if (ok(body.swarmLead)) out.swarmLead = body.swarmLead;
    if (typeof body.swarmCombo === "string") out.swarmCombo = body.swarmCombo.trim().slice(0, 80);
    const crew = { ...after, ...out };
    out.one = out.mode !== "compare";
    out.lead = out.mode === "swarm" ? crew.swarmLead || "" : "";
    out.to = out.mode === "one" ? [crew.oneAgent].filter(Boolean) : out.mode === "compare" ? crew.compare || [] : [crew.swarmLead].filter(Boolean);
    return out;
  }
  if (body.one === undefined && body.lead === undefined && body.to === undefined) return out;
  out.mode = modeOf({ ...after, mode: undefined });
  if (out.mode === "one" && ok(after.to?.[0])) out.oneAgent = after.to[0];
  if (out.mode === "compare" && after.to?.length) out.compare = [...known].filter((id) => after.to.includes(id));
  if (out.mode === "swarm" && ok(after.lead)) out.swarmLead = after.lead;
  return out;
}

/** The crew fields the page sees in a room view: only stored fields, plus the mode. */
export function crewView(room) {
  return {
    mode: modeOf(room),
    ...(room.oneAgent ? { oneAgent: room.oneAgent } : {}),
    ...(Array.isArray(room.compare) && room.compare.length ? { compare: room.compare } : {}),
    ...(room.swarmLead ? { swarmLead: room.swarmLead } : {}),
    ...(room.swarmCombo ? { swarmCombo: room.swarmCombo } : {}),
    ...(room.picks && Object.keys(room.picks).length ? { picks: room.picks } : {}),
  };
}
