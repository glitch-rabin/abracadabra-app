// A seat in a chat's Swarm: one model of one app, working one to four at a time, with a role when you gave it one.
// Every app but the lead has a seat of its own, kept in the chat's old fields (workerConfig, workers): how many of
// it work at once, and the model, effort and role you pinned. More models of an app, and the lead's own app at
// work beside the lead, are the chat's extra seats (extraSeats). Nothing here knows a server or a page.

export const MAX_COPIES = 4;
export const MAX_EXTRA_SEATS = 12;

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const copies = (value) => Math.max(0, Math.min(MAX_COPIES, Math.round(Number(value))));

/** A seat's name in a chat: the app for its own seat, the app and the model for an extra one. */
export const seatId = (seat) => (seat.extra ? `${seat.agent}+${seat.model || "auto"}` : seat.agent);

/** The extra seats a chat may keep: known apps, one seat per app and model, one to four at a time, twelve at most. */
export function cleanExtraSeats(raw, known) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const agent = String(item.agent || "").trim();
    if (!agent || !known.has(agent)) continue;
    const count = item.count === undefined ? 1 : Number.isFinite(Number(item.count)) ? copies(item.count) : 0;
    if (count < 1) continue;
    const model = line(item.model, 120);
    if (out.some((seat) => seat.agent === agent && seat.model === model)) continue;
    out.push({ agent, model, effort: line(item.effort, 40).toLowerCase(), role: line(item.role, 24), count });
    if (out.length === MAX_EXTRA_SEATS) break;
  }
  return out;
}

/** An app's own seat in a chat, as the chat's old fields say it. It is off (×0) for the lead. */
export function ownSeat(room, agentId) {
  const cfg = room?.workerConfig?.[agentId];
  const said = cfg && Number.isFinite(Number(cfg.count));
  const count = agentId === room?.lead ? 0 : said ? copies(cfg.count) : Array.isArray(room?.workers) ? (room.workers.includes(agentId) ? 1 : 0) : 1;
  return { agent: agentId, model: line(cfg?.model, 120), effort: line(cfg?.effort, 40).toLowerCase(), role: line(cfg?.role, 24), count, extra: false };
}

/** Every seat that works in this chat, in the apps' order: an app's own seat first, then its extra ones. */
export function seatsOf(room, agentIds) {
  const extras = Array.isArray(room?.extraSeats) ? room.extraSeats : [];
  const out = [];
  for (const id of agentIds) {
    const own = ownSeat(room, id);
    if (own.count > 0) out.push(own);
    for (const item of extras) {
      if (item?.agent !== id || !(copies(item.count) > 0)) continue;
      const model = line(item.model, 120);
      // One seat per app and model: an extra seat that says what the app's own seat says is no second seat.
      if (out.some((seat) => seat.agent === id && seat.model === model)) continue;
      out.push({ agent: id, model, effort: line(item.effort, 40).toLowerCase(), role: line(item.role, 24), count: copies(item.count), extra: true });
    }
  }
  return out;
}

/**
 * The seat a hand-off to one app lands in. `seats`: that app's seats, in order. `wanted`: the model the lead named
 * (its id or its name), or nothing. `names(text)`: the id of the model that goes by that name, or "". `free(seat)`:
 * does the seat have a place left.
 * - A model that a seat is pinned to: that seat, or the seat that takes any model. Never another model's seat.
 * - A model no seat is pinned to: the seat that takes any model. With no such seat your pin wins over the lead's wish.
 * - No model named: the seat that takes any model first, then the others.
 * The first of these with a free place. With none free, the first of them: the answer then says it is full.
 */
export function pickSeat(seats, wanted, { names = () => "", free = () => true } = {}) {
  if (!seats.length) return null;
  const any = seats.filter((seat) => !seat.model);
  const asked = String(wanted || "").trim().toLowerCase();
  const named = asked ? String(names(asked) || "").toLowerCase() : "";
  const meant = asked ? seats.filter((seat) => seat.model && (seat.model.toLowerCase() === asked || (named && seat.model.toLowerCase() === named))) : [];
  const order = asked ? (meant.length ? [...meant, ...any] : any.length ? any : seats) : [...any, ...seats.filter((seat) => seat.model)];
  return order.find((seat) => free(seat)) || order[0];
}
