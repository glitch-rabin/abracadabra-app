// codex-acp can prepend a thread's configured model even when the account's
// model/list omits it. Its parallel model[effort] list comes from the catalog.
// Never pass the synthetic entry back as a choice or as the Auto default.
export function codexCatalog(offers, opened) {
  const rows = opened.models?.availableModels;
  if (!Array.isArray(rows) || offers.via === "own") return offers;
  const ids = new Set(rows.map(row => String(row?.modelId ?? "").replace(/\[[^\]]+\]$/, "")).filter(Boolean));
  const list = offers.list.filter(item => ids.has(item.id));
  const selected = offers.current;
  const current = list.some(m => m.id === selected) ? selected : list[0]?.id || "";
  return { ...offers, selected, current, list, catalog: true };
}

// Some ACP versions emit the provider's rejection as regular message chunks and
// return end_turn. Match the complete diagnostic only, never a quoted excerpt.
const unsupported = /^(?:Warning: Model metadata for [`'"]([\w./-]+)[`'"] not found\. Defaulting to fallback metadata; this can degrade performance and cause issues\.\s*)?The [`'"]([\w./-]+)[`'"] model is not supported when using Codex with a ChatGPT account\.?$/i;

export function rejectedCodexModel(text) {
  if (typeof text !== "string" || text.length > 800) return "";
  const match = unsupported.exec(text.trim());
  return match && (!match[1] || match[1] === match[2]) ? match[2] : "";
}

export class CodexModelUnavailable extends Error {
  constructor(model) {
    super(`Codex couldn’t use ${model} with this account.`);
    this.model = model;
  }
}

// Preserve unrelated agent, effort and switch choices. Only hide a pick which
// already failed, and only until the user explicitly replaces it.
export function withoutModel(picks, agent, model) {
  if (!model || picks?.[agent]?.model !== model) return picks;
  const copy = { ...picks, [agent]: { ...picks[agent] } };
  delete copy[agent].model;
  if (!Object.keys(copy[agent]).length) delete copy[agent];
  return copy;
}

// Keep the original append-only log and message positions intact, including
// cursors for resumed sessions. In memory, previous failures count as notes.
export function recoverCodexHistory(room) {
  for (let i = 0; i < room.messages.length; i++) {
    const m = room.messages[i];
    if (m.kind !== "msg" || m.from !== "codex" || m.steps?.length || m.files?.length) continue;
    const model = rejectedCodexModel(m.text);
    if (!model) continue;
    room.messages[i] = {
      kind: "note", from: "system", agent: m.from, modelUnavailable: model,
      room: room.id, id: m.id, ts: m.ts, text: new CodexModelUnavailable(model).message,
      ...(m.by === "you" && !m.draft && !m.delegation ? { round: m.round } : {}),
    };
  }
  const last = room.messages.findLast(m => (m.kind === "note" && m.agent === "codex" && m.modelUnavailable && m.round)
    || (m.kind === "msg" && m.from === "codex" && !m.delegation && !m.draft));
  return last?.modelUnavailable;
}
