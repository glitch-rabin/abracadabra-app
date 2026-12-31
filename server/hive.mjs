// Swarm / Hive Orchestrator + Shared Task Blackboard + Saved Swarm Combos.
// Coordinates one Lead agent delegating parallel multi-dot subtasks across subscription workers
// (Claude, Codex, Grok, Hermes, Antigravity, Local) with:
//   - Per-provider parallel "dots" (e.g. 3x Grok or 2x Codex via ephemeral ACP sessions)
//   - Per-worker model & effort overrides (user-pinned or Lead-selected dynamically)
//   - Seats (server/seats.mjs): one model of one app each, so an app can work on several models at once,
//     and the lead's own app can work beside the lead on a seat you gave it
//   - Full untruncated worker output persistence (hive_result) — zero 2,400-char loss
//   - Exclusive per-project write lock, recursion guard, and auto-wake Lead synthesis
//   - Reusable Saved Swarm Combos persisted in <home>/swarms.json
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { writeWhole } from "./write.mjs";
import { cleanExtraSeats, seatsOf, pickSeat, seatId, MAX_COPIES } from "./seats.mjs";

const KINDS = new Set(["plan", "decision", "finding", "artifact", "blocker"]);
const MODES = new Set(["read", "write"]);
const MAX_ACTIVE_PER_ROOM = 8;
const pending = item => ["queued", "running", "stopping"].includes(item.status);
const MAX_PER_ROUND = 18;
const MAX_ENTRIES = 60;
const MAX_DELEGATIONS = 80;
const INLINE_WAIT_CHARS = 8000;
const MAX_FULL_CHARS = 65536;

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function cleanLine(value, max = 200) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function cleanBody(value, max = 4000) {
  return String(value ?? "").trim().slice(0, max);
}

function slugKey(value) {
  return cleanLine(value, 60)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function emptyBoard() {
  return { goal: "", entries: [], delegations: [] };
}

function summarizePlan(plan) {
  if (!plan?.lines?.length) return "";
  return plan.lines
    .map((line) => `${line.label}: ${line.left === null ? line.says : `${line.left}% left`}`)
    .join(" | ");
}

/** Normalize per-worker config map: { [agentId]: { count: 0..4, model: "", effort: "", role: "" } }: each app's own seat. */
export function normalizeWorkerConfig(raw, validAgentIds = null) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [agentId, item] of Object.entries(raw)) {
    const id = String(agentId || "").trim();
    if (!id || (validAgentIds && !validAgentIds.has(id))) continue;
    if (!item || typeof item !== "object") continue;
    const count = Number.isFinite(Number(item.count)) ? Math.max(0, Math.min(MAX_COPIES, Math.round(Number(item.count)))) : 1;
    const model = cleanLine(item.model, 120);
    const effort = cleanLine(item.effort, 40).toLowerCase();
    const role = cleanLine(item.role, 24);
    out[id] = { count, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(role ? { role } : {}) };
  }
  return out;
}

export class Hive {
  constructor({ store, roster, emit, dispatch, halt, isTurnActive, activeTurn, wakeLead, maxWaitMs = 30_000, maxConcurrentWorkers = 3 }) {
    this.store = store;
    this.roster = roster; // () => Member.view()-like objects (+ optional models[])
    this.emit = emit; // (event, payload)
    this.dispatch = dispatch; // ({ room, agentId, delegation, prompt, model, effort }) => void
    this.halt = halt; // (roomId, agentId, delegationId) => boolean
    this.isTurnActive = isTurnActive; // (roomId, agentId) => boolean
    this.activeTurn = activeTurn; // (roomId, agentId) => turn | null
    this.wakeLead = wakeLead; // ({ room, leadId, batch }) => void
    this.maxWaitMs = maxWaitMs;
    // Only delegated workers use this pool. A lead can always collect results or cancel a task.
    this.maxConcurrentWorkers = Number.isInteger(maxConcurrentWorkers) ? Math.max(1, Math.min(8, maxConcurrentWorkers)) : 3;
    this.running = new Set();
    this.queue = [];
    this.draining = false;
    this.boards = new Map(); // roomId -> { goal, entries, delegations }
    this.writeLocks = new Map(); // projectId -> { delegationId, roomId, agent }
    this.waiters = new Map(); // roomId -> Set<() => void>
    this.wokenBatches = new Set(); // `${roomId}:${leadId}:${parentRound}`
    this.combosFile = path.join(this.store.home, "swarms.json");
    this.customCombos = this.#loadCombos();
  }

  #file(roomId) {
    const room = this.store.rooms.get(roomId);
    if (!room) throw failure(404, "That chat is gone.");
    return path.join(room.dir, "blackboard.json");
  }

  #resultFile(roomId, delegationId) {
    const room = this.store.rooms.get(roomId);
    if (!room) throw failure(404, "That chat is gone.");
    return path.join(room.dir, "delegations", `${delegationId}.md`);
  }

  #loadCombos() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.combosFile, "utf8"));
      return Array.isArray(parsed) ? parsed.filter((item) => item?.id && item?.name) : [];
    } catch {
      return [];
    }
  }

  #saveCombos() {
    writeWhole(this.combosFile, JSON.stringify(this.customCombos, null, 2));
  }

  /** Built-in starter combos adapted to the ready agents on this Mac, plus user-saved Swarm combos. */
  combos() {
    const ready = this.roster().filter((a) => ["ready", "working"].includes(a.status));
    const ids = new Set(ready.map((a) => a.id));
    const has = (id) => ids.has(id);
    const defaultLead = (has("antigravity") && "antigravity") || (has("codex") && "codex") || (has("claude") && "claude") || ready[0]?.id || "";
    const builtins = [];

    if (ready.length >= 2) {
      const fullConfig = {};
      for (const a of ready) if (a.id !== defaultLead) fullConfig[a.id] = { count: 1 };
      builtins.push({
        id: "builtin:full-crew",
        name: "Full crew",
        builtin: true,
        about: "Every ready agent ×1, on Auto",
        lead: "",
        workers: null,
        workerConfig: fullConfig,
      });

      // Multi-dot research combo (e.g. 3x Grok if available, else 3x first non-lead sub)
      const researchLead = (has("claude") && "claude") || defaultLead;
      const scout = (has("grok") && "grok") || ready.find((a) => a.id !== researchLead)?.id || "";
      if (scout) {
        const cfg = { [scout]: { count: 3 } };
        if (has("codex") && researchLead !== "codex" && scout !== "codex") cfg.codex = { count: 1 };
        for (const a of ready) if (a.id !== researchLead && !cfg[a.id]) cfg[a.id] = { count: 0 };
        builtins.push({
          id: "builtin:research-3x",
          name: `Research ×3`,
          builtin: true,
          about: `${ready.find((a) => a.id === scout)?.name || scout} ×3, then one answer`,
          lead: researchLead,
          workers: Object.entries(cfg).filter(([, v]) => v.count > 0).map(([k]) => k),
          workerConfig: cfg,
        });
      }

      // Build and review combo (2x Codex + 1x Claude or top 2 subs)
      const coder = (has("codex") && "codex") || ready.find((a) => a.id !== defaultLead)?.id || "";
      const reviewer = (has("claude") && "claude") || ready.find((a) => a.id !== defaultLead && a.id !== coder)?.id || "";
      if (coder) {
        const buildLead = (has("antigravity") && "antigravity") || (reviewer && reviewer !== coder ? reviewer : defaultLead);
        const cfg = {};
        if (coder !== buildLead) cfg[coder] = { count: 2 };
        if (reviewer && reviewer !== buildLead) cfg[reviewer] = { count: 1 };
        for (const a of ready) if (a.id !== buildLead && !cfg[a.id]) cfg[a.id] = { count: 0 };
        builtins.push({
          id: "builtin:build-review",
          name: "Build and review",
          builtin: true,
          about: "Builders ×2 and a reviewer",
          lead: buildLead,
          workers: Object.entries(cfg).filter(([, v]) => v.count > 0).map(([k]) => k),
          workerConfig: cfg,
        });
      }
    }

    return [...builtins, ...this.customCombos.map((c) => ({ ...c, builtin: false }))];
  }

  saveCombo({ id, name, lead = "", workers = null, workerConfig = {}, extraSeats = [] }) {
    const cleanName = cleanLine(name, 40);
    if (!cleanName) throw failure(400, "Give this Swarm combo a name.");
    const validIds = new Set(this.roster().map((a) => a.id));
    const cleanLead = lead && validIds.has(lead) ? String(lead) : "";
    const cleanConfig = normalizeWorkerConfig(workerConfig, validIds);
    const cleanWorkers = Array.isArray(workers) ? workers.filter((w) => validIds.has(w)) : null;
    const comboId = id && !String(id).startsWith("builtin:") ? String(id) : `sw-${slugKey(cleanName) || randomUUID().slice(0, 6)}`;
    const record = {
      id: comboId,
      name: cleanName,
      lead: cleanLead,
      workers: cleanWorkers,
      workerConfig: cleanConfig,
      extraSeats: cleanExtraSeats(extraSeats, validIds),
      updatedAt: new Date().toISOString(),
    };
    const at = this.customCombos.findIndex((item) => item.id === comboId);
    if (at >= 0) this.customCombos[at] = record;
    else this.customCombos.push(record);
    this.#saveCombos();
    this.emit("swarms", { combos: this.combos() });
    return record;
  }

  deleteCombo(id) {
    const before = this.customCombos.length;
    this.customCombos = this.customCombos.filter((item) => item.id !== id);
    if (this.customCombos.length === before) throw failure(404, "No such saved Swarm combo.");
    this.#saveCombos();
    this.emit("swarms", { combos: this.combos() });
    return { ok: true };
  }

  /** Every seat that works in `room` (server/seats.mjs), in the roster's order: an app's own seat, then its extra ones. */
  seats(room, roster = this.roster()) {
    return seatsOf(room || {}, roster.map((agent) => agent.id));
  }

  /** Interrupted work is visible after restart, never silently replayed. */
  board(roomId) {
    if (this.boards.has(roomId)) return this.boards.get(roomId);
    const file = this.#file(roomId);
    let data = emptyBoard();
    let dirty = false;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object") {
        data = {
          goal: cleanLine(parsed.goal, 280),
          entries: Array.isArray(parsed.entries) ? parsed.entries : [],
          delegations: Array.isArray(parsed.delegations) ? parsed.delegations : [],
        };
      }
    } catch {
      // fresh blackboard
    }
    for (const item of data.delegations) {
      if (pending(item)) {
        item.status = "stopped";
        item.error = "Interrupted when abracadabra restarted.";
        item.finishedAt = new Date().toISOString();
        dirty = true;
      }
    }
    this.boards.set(roomId, data);
    if (dirty) this.#save(roomId, data);
    return data;
  }

  #save(roomId, data) {
    writeWhole(this.#file(roomId), JSON.stringify(data, null, 2));
  }

  #notify(roomId) {
    const board = this.board(roomId);
    this.emit("hive", this.view(roomId));
    const set = this.waiters.get(roomId);
    if (set) for (const wake of [...set]) wake();
    return board;
  }

  /** Clean view for the UI and API. */
  view(roomId) {
    const room = this.store.rooms.get(roomId);
    if (!room) return { room: roomId, lead: "", goal: "", entries: [], delegations: [], writeLock: null };
    const board = this.board(roomId);
    const lock = this.writeLocks.get(room.project) || null;
    return {
      room: roomId,
      lead: room.lead || "",
      goal: board.goal,
      entries: board.entries,
      delegations: board.delegations,
      writeLock: lock ? { agent: lock.agent, delegationId: lock.delegationId, roomId: lock.roomId } : null,
    };
  }

  /** Compact blackboard digest injected into agent prompts in this room (0ms RAM read). */
  digest(roomId, maxChars = 1500) {
    if (!this.store.rooms.has(roomId)) return "";
    const board = this.board(roomId);
    if (!board.goal && !board.entries.length && !board.delegations.length) return "";
    const lines = ["Shared task blackboard (live state for this chat):"];
    if (board.goal) lines.push(`Goal: ${board.goal}`);
    if (board.entries.length) {
      lines.push("Notes & decisions:");
      for (const entry of board.entries.slice(-10)) {
        lines.push(`- [${entry.kind}] ${entry.title} (${entry.by}): ${cleanLine(entry.body, 180)}`);
      }
    }
    const recent = board.delegations.slice(-6);
    if (recent.length) {
      lines.push("Workers:");
      for (const item of recent) {
        const who = item.slotLabel || item.agent;
        const tail = item.status === "done" ? cleanLine(item.summary, 140) : item.error ? cleanLine(item.error, 120) : cleanLine(item.task, 120);
        lines.push(`- ${item.id} -> ${who} [${item.mode}/${item.status}]: ${tail}`);
      }
    }
    const text = lines.join("\n");
    return text.length > maxChars ? `${text.slice(0, maxChars - 14)} ...(truncated)` : text;
  }

  /** Roster snapshot with live readiness, each app's seats (role, pinned model and effort, places, how many are at work), available models, efforts, and quota headroom. */
  agents(roomId, selfId = "") {
    const room = this.store.rooms.get(roomId);
    const lock = room ? this.writeLocks.get(room.project) || null : null;
    const board = room ? this.board(roomId) : emptyBoard();
    const active = board.delegations.filter(pending);
    const roster = this.roster();
    const seats = this.seats(room, roster);

    const list = roster.map((agent) => {
      const mine = seats.filter((seat) => seat.agent === agent.id);
      const cap = mine.reduce((sum, seat) => sum + seat.count, 0);
      const own = mine.find((seat) => !seat.extra) || {}; // the app's own seat: what you pinned on its row
      const atWork = active.filter((d) => d.agent === agent.id);
      return {
        id: agent.id,
        name: agent.name,
        self: agent.id === selfId,
        enabled: agent.id === selfId ? true : cap > 0,
        maxDots: cap,
        activeDots: atWork.length,
        status: agent.status,
        busy: agent.busy || 0,
        model: agent.modelLabel || agent.model || "",
        pinnedModel: own.model || "",
        effort: agent.effort || "",
        pinnedEffort: own.effort || "",
        // One line per seat: the lead hands work to a seat with "agent" and that seat's "model".
        seats: mine.map((seat) => ({ seat: seatId(seat), role: seat.role, model: seat.model, effort: seat.effort, maxDots: seat.count, activeDots: atWork.filter((d) => (d.seat || d.agent) === seatId(seat)).length })),
        models: Array.isArray(agent.models) ? agent.models.slice(0, 20) : [],
        efforts: Array.isArray(agent.efforts) ? agent.efforts.map((e) => e.id) : [],
        plan: summarizePlan(agent.plan),
        about: agent.about || "",
      };
    });
    return {
      agents: list,
      lead: room?.lead || "",
      activeCount: active.length,
      queuedCount: active.filter(item => item.status === "queued").length,
      maxConcurrentWorkers: this.maxConcurrentWorkers,
      maxActive: MAX_ACTIVE_PER_ROOM,
      writeLock: lock ? { agent: lock.agent, delegationId: lock.delegationId } : null,
    };
  }

  /** Update the room's shared task goal. */
  setGoal(roomId, goal) {
    const board = this.board(roomId);
    board.goal = cleanLine(goal, 280);
    this.#save(roomId, board);
    this.#notify(roomId);
    return board.goal;
  }

  /** Upsert a shared blackboard entry by key (or append with a generated key). */
  writeEntry(roomId, { key, title, body, kind = "finding", by = "you", goal }) {
    const board = this.board(roomId);
    if (typeof goal === "string" && goal.trim()) board.goal = cleanLine(goal, 280);
    const cleanTitle = cleanLine(title, 140);
    const text = cleanBody(body, 4000);
    if (!cleanTitle && !text && !goal) throw failure(400, "Provide a title and body (or a goal) for the blackboard.");
    let entry = null;
    if (cleanTitle || text) {
      const safeKind = KINDS.has(kind) ? kind : "finding";
      const safeKey = slugKey(key) || slugKey(cleanTitle) || `item-${randomUUID().slice(0, 6)}`;
      const now = new Date().toISOString();
      const existing = board.entries.find((item) => item.key === safeKey);
      if (existing) {
        existing.title = cleanTitle || existing.title;
        existing.body = text || existing.body;
        existing.kind = safeKind;
        existing.by = cleanLine(by, 40) || "you";
        existing.ts = now;
        entry = existing;
      } else {
        entry = {
          id: `b${randomUUID().replace(/-/g, "").slice(0, 10)}`,
          key: safeKey,
          title: cleanTitle || safeKey,
          body: text,
          kind: safeKind,
          by: cleanLine(by, 40) || "you",
          ts: now,
        };
        board.entries.push(entry);
        if (board.entries.length > MAX_ENTRIES) board.entries = board.entries.slice(-MAX_ENTRIES);
      }
    }
    this.#save(roomId, board);
    this.#notify(roomId);
    return { goal: board.goal, entry };
  }

  /** Remove an entry from the room's blackboard (human action from UI). */
  removeEntry(roomId, entryId) {
    const board = this.board(roomId);
    const before = board.entries.length;
    board.entries = board.entries.filter((item) => item.id !== entryId && item.key !== entryId);
    if (board.entries.length === before) throw failure(404, "No such blackboard note.");
    this.#save(roomId, board);
    this.#notify(roomId);
    return { ok: true };
  }

  /** Clear finished entries / reset blackboard for a fresh task. */
  clear(roomId) {
    const board = this.board(roomId);
    board.goal = "";
    board.entries = [];
    board.delegations = board.delegations.filter(pending);
    this.#save(roomId, board);
    this.#notify(roomId);
    return this.view(roomId);
  }

  /**
   * Non-blocking async delegation from a Lead agent to a worker dot.
   * The work lands in a seat of the target app (server/seats.mjs): the seat of the model the lead names, else the
   * app's own seat. Each seat holds up to four at a time, with the model and effort you pinned on it.
   * `worker`: the hand-off the caller itself works on, when the caller is a worker (its door says so).
   */
  /** Was this worker's hand-off one that may change files? One that is not known (any more) may not. */
  mayWrite(roomId, id) {
    return this.board(roomId).delegations.some((item) => item.id === id && item.mode === "write");
  }

  delegate(parentMember, room, { agent, task, mode = "read", files = [], model = "", effort = "" }, { worker = "" } = {}) {
    const targetId = String(agent || "").trim().toLowerCase();
    const roster = this.roster();
    const target = roster.find((item) => item.id === targetId || item.name.toLowerCase() === targetId);
    if (!target) {
      const names = roster.map((item) => `${item.id} (${item.status})`).join(", ");
      throw failure(400, `Unknown agent "${agent}". Available agents: ${names}.`);
    }
    const seats = this.seats(room, roster).filter((seat) => seat.agent === target.id);
    // The lead's own app works beside the lead only on a seat you gave it.
    if (target.id === parentMember.id && !seats.length) {
      throw failure(400, `Cannot delegate a subtask to yourself: ${target.name} has no seat of its own in this chat's Swarm. Pick another agent or do it directly.`);
    }
    if (!["ready", "working"].includes(target.status)) {
      throw failure(400, `${target.name} is not ready right now (status: ${target.status}). Pick a ready agent from hive_agents.`);
    }
    if (!seats.length) {
      throw failure(403, `${target.name} is disabled in this chat's Swarm worker pool. Pick an enabled agent from hive_agents.`);
    }
    // Prevent recursive delegation loops from worker turns. A worker's own door says so (`worker`), which also
    // tells a worker in the lead's own app from the lead.
    const callerTurn = this.activeTurn?.(room.id, parentMember.id);
    if (worker || callerTurn?.delegation) {
      throw failure(403, "Worker turns cannot recursively delegate. Finish your assigned subtask and report back to the lead.");
    }
    if (!room.lead || room.lead !== parentMember.id) {
      throw failure(403, "Only this chat's lead hands out work, and only while the chat is in Swarm.");
    }
    const cleanTask = cleanBody(task, 6000);
    if (!cleanTask) throw failure(400, 'Provide a clear "task" description for the worker.');
    const safeMode = MODES.has(mode) ? mode : "read";

    const board = this.board(room.id);
    if (room.archived || callerTurn?.cancelled) throw failure(409, "This Swarm is stopped.");
    const activeInRoom = board.delegations.filter(pending);
    if (activeInRoom.length >= MAX_ACTIVE_PER_ROOM) {
      throw failure(429, `Already running or waiting on ${MAX_ACTIVE_PER_ROOM} workers in this chat. Wait for one to finish with hive_wait or cancel one.`);
    }
    const activeForAgent = activeInRoom.filter((item) => item.agent === target.id);
    // A hand-off kept before seats names none: it sat in the app's own seat.
    const atWork = (one) => activeForAgent.filter((item) => (item.seat || item.agent) === seatId(one)).length;
    const names = (text) => (Array.isArray(target.models) ? target.models.find((item) => String(item.name || "").toLowerCase() === text)?.id || "" : "");
    const seat = pickSeat(seats, cleanLine(model, 120), { names, free: (one) => atWork(one) < one.count });
    const cap = seat.count;
    if (atWork(seat) >= cap) {
      const who = seat.model ? `${target.name}'s ${seat.model} seat` : target.name;
      throw failure(
        409,
        cap === 1
          ? `${who} already has an active delegation in this chat (dot cap: 1). Wait with hive_wait or raise ${target.name}'s dot count in the Swarm panel.`
          : `${who} already has ${atWork(seat)}/${cap} parallel dots running. Wait for one with hive_wait.`,
      );
    }
    const parentRound = callerTurn?.round || room.messages.findLast((m) => m.from === "you")?.id || "manual";
    const roundCount = board.delegations.filter((item) => item.parentRound === parentRound).length;
    if (roundCount >= MAX_PER_ROUND) {
      throw failure(429, `Reached the safety cap of ${MAX_PER_ROUND} delegations for this turn. Synthesize what you have for the user.`);
    }

    // Exclusive write lock per project folder so parallel workers never clobber each other's files.
    if (safeMode === "write") {
      const existingLock = this.writeLocks.get(room.project);
      if (existingLock) {
        const owner = roster.find((item) => item.id === existingLock.agent)?.name || existingLock.agent;
        throw failure(
          409,
          `${owner} already holds the write lock on this project folder (delegation ${existingLock.delegationId}). Wait with hive_wait before launching another write worker, or use mode: "read".`,
        );
      }
    }

    // Resolve model & effort: what you pinned on the seat takes strict precedence over the Lead's suggestion.
    const effectiveModel = seat.model || cleanLine(model, 120);
    const effectiveEffort = seat.effort || cleanLine(effort, 40).toLowerCase();

    // Assign a human-readable dot number (#1, #2, ...) whenever the app holds more than one place or one is active.
    // The numbers run over all of the app's seats, so two workers of one app never share a name.
    const places = seats.reduce((sum, one) => sum + one.count, 0);
    const usedSlots = new Set(activeForAgent.map((d) => d.slot || 1));
    let slot = 1;
    while (usedSlots.has(slot)) slot++;
    const slotLabel = places > 1 || slot > 1 ? `${target.name} #${slot}` : target.name;

    const cleanFiles = (Array.isArray(files) ? files : []).map((f) => cleanLine(f, 260)).filter(Boolean).slice(0, 20);
    const id = `d${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const delegation = {
      id,
      room: room.id,
      project: room.project,
      parentAgent: parentMember.id,
      parentName: parentMember.name,
      parentRound,
      agent: target.id,
      agentName: target.name,
      seat: seatId(seat),
      role: seat.role,
      slot,
      slotLabel,
      requestedModel: effectiveModel,
      requestedEffort: effectiveEffort,
      actualModel: "",
      task: cleanTask,
      mode: safeMode,
      files: cleanFiles,
      status: this.running.size >= this.maxConcurrentWorkers || this.queue.length ? "queued" : "running",
      summary: "",
      fullLength: 0,
      truncated: false,
      changedFiles: [],
      ms: 0,
      createdAt: new Date().toISOString(),
      finishedAt: "",
      error: "",
    };

    if (safeMode === "write") {
      this.writeLocks.set(room.project, { delegationId: id, roomId: room.id, agent: target.id });
    }
    const previous = board.delegations;
    board.delegations = [...previous, delegation];
    // History pruning must not evict a slow worker (and lose its eventual finish callback).
    if (board.delegations.length > MAX_DELEGATIONS) board.delegations.splice(board.delegations.findIndex(item => !pending(item)), 1);
    this.wokenBatches.delete(`${room.id}:${parentMember.id}:${parentRound}`);
    const modeNote =
      safeMode === "read"
        ? "Mode: READ-ONLY. Do NOT modify files or run mutating commands. Inspect, analyze, verify, or draft a recommendation and report back concisely. The app refuses a change to a file from you."
        : "Mode: WRITE. You hold the exclusive write lock on this project folder for this subtask. Make targeted edits, verify your work, and report changed files + verification results concisely.";
    const focusFiles = cleanFiles.length ? `\nRelevant files:\n${cleanFiles.map((file) => `- ${file}`).join("\n")}` : "";
    const prompt = [
      `[Delegated subtask ${id} (${slotLabel}) from lead ${parentMember.name}]`,
      seat.role ? `Your role in this Swarm: ${seat.role}.` : "",
      modeNote,
      `Task:\n${cleanTask}${focusFiles}`,
      "Keep your reply crisp, concrete, and structured so the lead can synthesize it cleanly. Do not @mention other agents.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const job = { room, agentId: target.id, delegation, prompt, model: effectiveModel, effort: effectiveEffort };
    if (delegation.status === "queued") {
      // A failed save must never leave a runnable job behind after the caller sees an error.
      try {
        this.#save(room.id, board);
      } catch (err) {
        board.delegations = previous;
        this.#releaseLock(delegation);
        throw err;
      }
      this.queue.push(job);
      this.#notify(room.id);
    } else this.#start(job);

    return {
      id: delegation.id,
      agent: delegation.agent,
      agentName: delegation.slotLabel,
      slot: delegation.slot,
      model: effectiveModel || target.model || "",
      effort: effectiveEffort || target.effort || "",
      mode: delegation.mode,
      status: delegation.status,
      message: `${delegation.status === "queued" ? "Queued" : "Dispatched"} ${delegation.id} for ${delegation.slotLabel}${seat.role ? ` (${seat.role})` : ""}${effectiveModel ? ` [${effectiveModel}]` : ""} (${delegation.mode}). Use hive_wait to collect results, or finish your turn and you will be woken automatically when all active workers finish.`,
    };
  }

  #start(job) {
    const { room, delegation } = job;
    const queued = delegation.status === "queued";
    delegation.status = "running";
    delegation.startedAt = new Date().toISOString();
    this.running.add(delegation);
    try {
      this.#save(room.id, this.board(room.id));
      this.#notify(room.id);
      this.dispatch(job);
    } catch (err) {
      this.finish(room.id, delegation.id, { error: err?.message || "Worker could not start." });
      if (!queued) throw err;
    }
  }

  #drain() {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length && this.running.size < this.maxConcurrentWorkers) {
        const job = this.queue.shift();
        const d = job.delegation;
        const room = this.store.rooms.get(d.room);
        if (!room) {
          this.#releaseLock(d);
          continue;
        }
        if (room.archived || room.project !== d.project || room.lead !== d.parentAgent ||
            !this.seats(room).some(seat => seatId(seat) === d.seat)) {
          this.finish(d.room, d.id, { stopped: true, error: "The chat or its Swarm changed while this task was queued." });
        } else if (!this.roster().some(agent => agent.id === d.agent && ["ready", "working"].includes(agent.status))) {
          this.finish(d.room, d.id, { error: "The agent became unavailable while this task was queued." });
        } else this.#start(job);
      }
    } finally {
      this.draining = false;
    }
  }

  #releaseLock(delegation) {
    const lock = this.writeLocks.get(delegation.project);
    if (lock && lock.delegationId === delegation.id) this.writeLocks.delete(delegation.project);
  }

  #readFullOutput(roomId, delegation) {
    try {
      const file = this.#resultFile(roomId, delegation.id);
      if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
    } catch {
      // fall back to summary
    }
    return delegation.summary || "";
  }

  /** Called by server/index.mjs whenever a delegated worker turn settles (done, stopped, or failed). */
  finish(roomId, delegationId, { text = "", files = [], stopped = false, error = "", ms = 0, model = "" } = {}) {
    if (!this.store.rooms.has(roomId)) {
      const orphan = [...this.running].find(d => d.room === roomId && d.id === delegationId);
      if (orphan) {
        this.running.delete(orphan);
        this.#releaseLock(orphan);
        this.#drain();
      }
      return;
    }
    const board = this.board(roomId);
    const delegation = board.delegations.find((item) => item.id === delegationId);
    if (!delegation || !pending(delegation)) return;

    if (delegation.status === "queued") this.queue = this.queue.filter(job => job.delegation !== delegation);
    if (delegation.status === "stopping") stopped = true;
    this.running.delete(delegation);
    this.#releaseLock(delegation);
    delegation.finishedAt = new Date().toISOString();
    delegation.ms = ms || (delegation.startedAt ? Math.max(0, Date.now() - Date.parse(delegation.startedAt)) : 0);
    delegation.changedFiles = Array.isArray(files) ? files.slice(0, 20) : [];
    if (model) delegation.actualModel = cleanLine(model, 120);

    const full = cleanBody(text, MAX_FULL_CHARS);
    delegation.fullLength = full.length;
    delegation.truncated = full.length > INLINE_WAIT_CHARS;
    if (full) {
      try {
        const outFile = this.#resultFile(roomId, delegation.id);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        writeWhole(outFile, full);
      } catch {
        // best-effort full output persistence
      }
    }

    if (stopped) {
      delegation.status = "stopped";
      delegation.error = cleanLine(error || "Worker was stopped.", 300);
      delegation.summary = cleanBody(full, 1600);
    } else if (error) {
      delegation.status = "failed";
      delegation.error = cleanLine(error, 300);
      delegation.summary = cleanBody(full, 1600);
    } else {
      delegation.status = "done";
      delegation.summary = cleanBody(full, 1600);
    }
    try {
      this.#save(roomId, board);
      this.#notify(roomId);
    } finally {
      this.#drain();
    }

    // Auto-wake Lead synthesis if the Lead already ended its turn while workers were running,
    // and every worker in this batch has now settled.
    const batchKey = `${roomId}:${delegation.parentAgent}:${delegation.parentRound}`;
    const siblings = board.delegations.filter((item) => item.parentAgent === delegation.parentAgent && item.parentRound === delegation.parentRound);
    if (!siblings.some(pending) && siblings.some(item => item.status !== "stopped") &&
        !this.wokenBatches.has(batchKey) && !this.isTurnActive?.(roomId, delegation.parentAgent)) {
      this.wokenBatches.add(batchKey);
      const room = this.store.rooms.get(roomId);
      if (room && !room.archived && room.project === delegation.project && room.lead === delegation.parentAgent && this.wakeLead) {
        const enriched = siblings.map((item) => ({ ...item, fullOutput: this.#readFullOutput(roomId, item) }));
        this.wakeLead({ room, leadId: delegation.parentAgent, batch: enriched });
      }
    }
  }

  /** Read the full untruncated output of a completed delegation (with optional pagination). */
  readResult(roomId, delegationId, { offset = 0, limit = 16000 } = {}) {
    const board = this.board(roomId);
    const item = board.delegations.find((d) => d.id === delegationId);
    if (!item) throw failure(404, `No delegation with id "${delegationId}".`);
    const full = this.#readFullOutput(roomId, item);
    const start = Math.max(0, Math.min(full.length, Math.floor(Number(offset) || 0)));
    const size = Math.max(500, Math.min(32000, Math.floor(Number(limit) || 16000)));
    const slice = full.slice(start, start + size);
    const nextOffset = start + slice.length;
    return {
      id: item.id,
      agent: item.agent,
      agentName: item.slotLabel || item.agentName,
      model: item.actualModel || item.requestedModel || "",
      mode: item.mode,
      status: item.status,
      changedFiles: item.changedFiles || [],
      error: item.error || "",
      ms: item.ms || 0,
      fullLength: full.length,
      offset: start,
      nextOffset,
      hasMore: nextOffset < full.length,
      text: slice,
    };
  }

  /** Bounded non-blocking wait (<=30s) returning up to 8,000 chars inline per worker + hive_result pointer if longer. */
  async wait(roomId, { ids, timeoutSeconds = 25 } = {}) {
    const board = this.board(roomId);
    const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
    // Hold the original batch, including queued workers, as individual members finish.
    const active = board.delegations.filter(pending);
    const items = wanted ? board.delegations.filter(item => wanted.has(item.id)) : active.length ? active : board.delegations.slice(-6);
    if (items.some(pending)) {
      const ms = Math.min(Math.max(Number(timeoutSeconds) || 25, 1) * 1000, this.maxWaitMs);
      await new Promise((resolve) => {
        let timer = null;
        const done = () => {
          clearTimeout(timer);
          this.waiters.get(roomId)?.delete(check);
          resolve();
        };
        const check = () => {
          if (!items.some(pending)) done();
        };
        if (!this.waiters.has(roomId)) this.waiters.set(roomId, new Set());
        this.waiters.get(roomId).add(check);
        timer = setTimeout(done, ms);
        timer.unref?.();
      });
    }

    const waiting = items.filter(pending).map(item => item.id);
    return {
      settled: waiting.length === 0,
      pending: waiting,
      delegations: items.map((item) => {
        const full = pending(item) ? "" : this.#readFullOutput(roomId, item);
        const inline = full.slice(0, INLINE_WAIT_CHARS);
        return {
          id: item.id,
          agent: item.agent,
          agentName: item.slotLabel || item.agentName,
          slot: item.slot || 1,
          model: item.actualModel || item.requestedModel || "",
          mode: item.mode,
          status: item.status,
          summary: inline || item.summary,
          fullLength: full.length || item.fullLength || 0,
          truncated: full.length > INLINE_WAIT_CHARS,
          changedFiles: item.changedFiles,
          error: item.error,
          ms: item.ms,
        };
      }),
    };
  }

  /** Stop and archive routes interrupt active turns separately. Queued work has no turn yet. */
  stopQueued(roomId, agent = "") {
    const board = this.boards.get(roomId);
    if (!board) return 0;
    const waiting = [];
    for (const d of board.delegations.filter(pending)) {
      if (!agent || agent === d.parentAgent) this.wokenBatches.add(`${roomId}:${d.parentAgent}:${d.parentRound}`);
      if (d.status === "queued" && (!agent || agent === d.agent || agent === d.parentAgent)) waiting.push(d);
    }
    for (const d of waiting) this.finish(roomId, d.id, { stopped: true, error: "Cancelled before starting." });
    return waiting.length;
  }

  /** Keep a running worker's slot and write lock until the program actually stops. */
  cancel(roomId, delegationId) {
    const board = this.board(roomId);
    const delegation = board.delegations.find((item) => item.id === delegationId);
    if (!delegation) throw failure(404, `No delegation with id "${delegationId}".`);
    if (!pending(delegation) || delegation.status === "stopping") return { id: delegation.id, status: delegation.status, message: `Delegation ${delegation.id} is already ${delegation.status}.` };
    if (delegation.status === "running" && this.halt?.(roomId, delegation.agent, delegation.id) && delegation.status === "running") {
      delegation.status = "stopping";
      this.#save(roomId, board);
      this.#notify(roomId);
      return { id: delegation.id, status: "stopping", message: `Stopping ${delegation.slotLabel || delegation.agentName}.` };
    }
    this.finish(roomId, delegation.id, { stopped: true, error: "Cancelled." });
    return { id: delegation.id, status: "stopped", message: `Stopped ${delegation.slotLabel || delegation.agentName}'s delegation ${delegation.id}.` };
  }
}
