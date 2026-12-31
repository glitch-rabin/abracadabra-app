import { ready, proven, pickOne, tick, tickAll, setPick, setLead, applyCombo, comboOf, bodyOf, seatRows, addSeat, setSeatCount, seatDotClick, setSeat, ROLES } from "/ui/crew.js";

export const remaining = line => Number.isFinite(line.left) ? line.left + "% left" : line.says;
function resetTime(text) {
  const date = /^resets (\d{4}-\d\d-\d\dT[\d:.]+Z)$/.exec(text || "");
  if (!date || !Number.isFinite(Date.parse(date[1]))) return text;
  return "resets " + new Date(date[1]).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
}

export function usageRows(el, lines) {
  return lines.map(line => el("div",{class:"pm-limit"},
    el("span",{text:line.label}),
    Number.isFinite(line.left) ? el("span",{class:"meter " + (line.left <= 15 ? "is-low" : "is-left")},
      el("i",{style:"width:" + Math.max(0,Math.min(100,line.left)) + "%"})) : el("span"),
    el("span",{},remaining(line),line.resets && el("span",{class:"pm-reset",text:resetTime(line.resets)}))));
}

const LEVEL_WORDS = { xhigh: "Extra high" };
export const capital = (word) => (word ? word[0].toUpperCase() + word.slice(1) : "");

export function levelName(level) {
  if (!level?.id) return "";
  const own = String(level.name || level.id);
  return own.toLowerCase() === String(level.id).toLowerCase() ? LEVEL_WORDS[level.id] || capital(String(level.id)) : own;
}

export const shortModel = (name) => String(name || "").split(/[·/]/).pop().trim();

export const STATUS_WORDS = {
  ready: "Ready",
  working: "Busy",
  "sign-in": "Needs a sign-in",
  checking: "Checking",
  missing: "Not installed",
  off: "Not running",
};

export const FIX_LABELS = {
  "sign-in": "Sign in",
  missing: "Install it",
  off: "Check again",
};

export const statusWord = (status, agent = null) => (agent?.needsKey && status === "sign-in" ? "Needs key" : agent?.notSetUp && status === "off" ? "Not ready" : STATUS_WORDS[status] || status || "");
export const fixLabel = (status, agent = null) => (agent?.needsKey && status === "sign-in" ? "Add key" : FIX_LABELS[status] || "");

function modelNameFor(agent, crew, lists) {
  if (!agent) return "";
  const pick = crew?.picks?.[agent.id] || {};
  const list = lists?.get(agent.id);
  if (pick.model === "auto") return "Auto";
  if (pick.model) {
    const found = (list?.models || []).find((m) => m.id === pick.model);
    return shortModel(found?.name || pick.model);
  }
  if (agent.modelLabel) return shortModel(agent.modelLabel);
  if (list?.models?.length) {
    const id = agent.model || list.current || "";
    const found = list.models.find((m) => m.id === id);
    if (found) return shortModel(found.name);
  }
  return "";
}

function offerFor(agent, pickModel, lists) {
  if (!agent || !ready(agent)) return { levels: [], startsAt: "" };
  if (!pickModel) return { levels: agent.efforts || [], startsAt: agent.effort || "" };
  const list = lists?.get(agent.id);
  const targetId = pickModel === "auto" ? list?.own || list?.current || "" : pickModel;
  const item = (list?.models || []).find((m) => m.id === targetId);
  if (Array.isArray(item?.efforts)) return { levels: item.efforts, startsAt: item.startsAt || "" };
  return { levels: agent.efforts || [], startsAt: agent.effort || "" };
}

function checkedEffortFor(agent, pick, offer) {
  const { levels, startsAt } = offer;
  if (!levels.length) return "";
  const preferred = pick?.effort || agent?.effort || startsAt || "";
  if (levels.some((l) => l.id === preferred)) return preferred;
  if (startsAt && levels.some((l) => l.id === startsAt)) return startsAt;
  return "";
}

function effortNameFor(agent, crew, lists) {
  if (!agent) return "";
  const pick = crew?.picks?.[agent.id] || {};
  const offer = offerFor(agent, pick.model, lists);
  const id = checkedEffortFor(agent, pick, offer);
  if (!id) return "";
  const found = offer.levels.find((l) => l.id === id) || (agent.efforts || []).find((l) => l.id === id);
  return levelName(found || { id });
}

/** One short summary of the model and effort an agent will use in this chat: "Big 2 · Low". */
export function modelLine(agent, crew, lists) {
  if (!agent || !ready(agent)) return "";
  return [modelNameFor(agent, crew, lists), effortNameFor(agent, crew, lists)].filter(Boolean).join(" · ");
}

/** A seat's model as its row names it: the model's short name, or "Auto" for the app's own model. */
export function seatModel(agent, model, lists) {
  if (!model) return "Auto";
  return shortModel((lists?.get(agent?.id)?.models || []).find((m) => m.id === model)?.name || model);
}

/** What a seat is for and how hard it thinks: "Builder · High". With neither: "Any work". */
function seatWork(agent, seat, lists) {
  const { levels } = offerFor(agent, seat.model, lists);
  const effort = seat.effort ? levelName(levels.find((l) => l.id === seat.effort) || (agent?.efforts || []).find((l) => l.id === seat.effort) || { id: seat.effort }) : "";
  return [seat.role, effort].filter(Boolean).join(" · ") || "Any work";
}

const isOnOffSwitch = (extra) =>
  Array.isArray(extra?.list) && extra.list.length === 2 && extra.list.some((x) => x.id === "on") && extra.list.some((x) => x.id === "off");

/** The crew picker (#crew) and its side panel (#crew-side): One, Compare and Swarm. */
export function createCrewPicker(ctx) {
  const { el, fill, icon, api, state, flash, placeOver, fixAgent, mark, crew, saveCrew, onAgentChange, onListChange } = ctx;

  const pop = el("div", { id: "crew", class: "crew-pop glass-pop", popover: "auto", role: "dialog", "aria-label": "Who answers" });
  const body = el("div", { class: "crew-body" });
  const side = el("div", { id: "crew-side", class: "crew-pop crew-side glass-pop", popover: "auto", role: "dialog" });
  pop.append(body, side);
  document.body.append(pop);

  let anchorEl = null;
  let compareAgent = "";
  let sideState = null; // null | { kind: "leadpick" } | { kind: "lead" } | { kind: "add" } | { kind: "worker", id: a seat's key }
  let sideWasKey = "";
  let naming = false;
  let comboDraft = "";
  let findValue = "";
  let findFor = "";
  const freshAsked = new Set();
  const reading = new Set();
  const pollers = new Map(); // agentId -> { timer, tries }
  const recheck = new Set(); // agentId -> agent event came while a list read was in flight
  const hasNullEfforts = (got) => Array.isArray(got?.models) && got.models.some((m) => m.efforts === null);

  const agents = () => [...state.agents.values()];
  const isOpen = () => pop.matches(":popover-open");
  const sideIsOpen = () => side.matches(":popover-open");
  const sideKeyOf = (s) => (!s ? "" : s.kind === "worker" ? `worker:${s.id}` : s.kind);

  function faceOf(id, off = false) {
    const node = mark(id, off);
    node.dataset.agent = id;
    return node;
  }

  /** A seat's row, by the seat's key (a key can hold a model's id, so it is compared, not put into a selector). */
  const seatRow = (key) => [...body.querySelectorAll(".crew-wrow[data-worker]")].find((row) => row.dataset.worker === key) || null;

  function sideRow() {
    if (!sideState) return null;
    if (sideState.kind === "leadpick") return body.querySelector("#crew-lead-pick");
    if (sideState.kind === "lead") return body.querySelector("#crew-lead-effort");
    if (sideState.kind === "add") return body.querySelector("#crew-seat-add");
    if (sideState.kind === "worker") return seatRow(sideState.id)?.querySelector(".crew-ovr .crew-me") || null;
    return null;
  }

  function syncSideExpanded() {
    const openKey = sideIsOpen() ? sideKeyOf(sideState) : "";
    const lp = body.querySelector("#crew-lead-pick");
    if (lp) lp.setAttribute("aria-expanded", String(openKey === "leadpick"));
    const lm = body.querySelector("#crew-lead-effort");
    if (lm) lm.setAttribute("aria-expanded", String(openKey === "lead"));
    const add = body.querySelector("#crew-seat-add");
    if (add) add.setAttribute("aria-expanded", String(openKey === "add"));
    for (const row of body.querySelectorAll(".crew-wrow[data-worker]")) {
      const btn = row.querySelector(".crew-ovr .crew-me");
      if (btn) btn.setAttribute("aria-expanded", String(openKey === `worker:${row.dataset.worker}`));
    }
  }

  function place() {
    if (!isOpen() || !anchorEl?.isConnected) return;
    // In an empty chat the composer sits halfway down the window. A long
    // model list must scroll before it can cover the prompt or the chip.
    const box = anchorEl.closest("#desk .surface")?.getBoundingClientRect();
    if (box) {
      const room = Math.floor(Math.max(box.top - 45, innerHeight - box.bottom - 17));
      pop.style.setProperty("--picker-room", Math.max(172,room)+"px");
    }
    if (sideIsOpen()) placeOver(pop, anchorEl, { side, row: sideRow() });
    else placeOver(pop, anchorEl);
  }

  function stopWatch(id) {
    const p = pollers.get(id);
    if (p) {
      clearTimeout(p.timer);
      pollers.delete(id);
    }
  }

  function watchList(id) {
    if (!hasNullEfforts(state.lists.get(id))) {
      stopWatch(id);
      return;
    }
    const cur = pollers.get(id) || { timer: null, tries: 0 };
    if (cur.timer || cur.tries >= 10) return;
    cur.timer = setTimeout(() => {
      cur.timer = null;
      cur.tries += 1;
      const agent = state.agents.get(id);
      if (!agent || !ready(agent) || !hasNullEfforts(state.lists.get(id))) {
        stopWatch(id);
        return;
      }
      fetchModels(agent, false);
    }, 500);
    pollers.set(id, cur);
  }

  function fetchModels(agent, fresh = false) {
    if (!agent || !ready(agent) || reading.has(agent.id)) return;
    if (fresh) {
      freshAsked.add(agent.id);
      stopWatch(agent.id);
    }
    reading.add(agent.id);
    api(`/api/agents/${agent.id}/models${fresh ? "?fresh=1" : ""}`)
      .then((got) => {
        state.lists.set(agent.id, got);
        onListChange?.();
        if (hasNullEfforts(got)) watchList(agent.id);
        else stopWatch(agent.id);
      })
      .catch((err) => {
        if (!state.lists.has(agent.id)) state.lists.set(agent.id, { models: [], current: "", error: err.message });
        if (isOpen()) redraw();
      })
      .finally(() => {
        reading.delete(agent.id);
        if (recheck.delete(agent.id) && hasNullEfforts(state.lists.get(agent.id))) {
          const cur = state.agents.get(agent.id);
          if (cur && ready(cur)) fetchModels(cur, false);
        }
      });
  }

  /** The page dropped every list of models (it loaded again after the server came back): the next time a Model
   * column opens, its list is read anew, fresh, as on a new page. */
  function forgetLists() {
    freshAsked.clear();
    for (const poller of pollers.values()) clearTimeout(poller.timer);
    pollers.clear();
  }

  function ensureModels(agent, fresh = true) {
    if (!agent || !ready(agent) || reading.has(agent.id)) return;
    if (fresh && freshAsked.has(agent.id)) {
      watchList(agent.id);
      return;
    }
    if (!fresh && state.lists.has(agent.id)) {
      watchList(agent.id);
      return;
    }
    fetchModels(agent, fresh);
  }

  function onAgent(id) {
    if (reading.has(id)) {
      recheck.add(id);
      return;
    }
    if (!hasNullEfforts(state.lists.get(id))) return;
    const agent = state.agents.get(id);
    if (agent && ready(agent)) fetchModels(agent, false);
  }

  /** A program's own switch, in this chat: what the chat picked, else the agent's own. */
  const switchIn = (c, agent, extra) => c?.picks?.[agent.id]?.settings?.[extra.id] || extra.value;

  /** Flip a switch for this chat only, like a model or an effort picked here. The agent's own stays as it is. */
  function toggleSwitch(agent, extra) {
    saveCrew(setPick(crew(), agent.id, { settings: { [extra.id]: switchIn(crew(), agent, extra) === "on" ? "off" : "on" } }));
  }

  /** Flip the agent's own value of a switch: every chat that never flipped the switch follows it. */
  const toggleDefault = (agent, extra) => setDefault(agent, extra, extra.value === "on" ? "off" : "on");
  async function setDefault(agent, extra, value) {
    try {
      const fresh = await api(`/api/agents/${agent.id}/setting`, { id: extra.id, value });
      state.agents.set(fresh.id, fresh);
      onAgentChange?.();
    } catch (err) {
      flash(err.message);
    }
  }

  function fixButton(agent, own = false) {
    const label = fixLabel(agent.status, agent);
    if (!label) return null;
    const go = (event) => {
      event.stopPropagation();
      event.preventDefault();
      close();
      fixAgent(agent);
    };
    const attrs = own
      ? { type: "button", class: "crew-btn crew-fix", text: label, onclick: go }
      : {
          class: "crew-btn crew-fix",
          role: "button",
          tabindex: "0",
          text: label,
          onclick: go,
          onkeydown: (event) => {
            if (event.key === "Enter" || event.key === " ") go(event);
          },
        };
    return el(own ? "button" : "span", attrs);
  }

  /** A change to one seat (its model, effort or role). The open panel follows a seat that another model renames. */
  function applySeat(key, patch) {
    const got = setSeat(crew(), key, patch);
    if (!got) return void flash("That model already works here");
    if (sideState?.kind === "worker" && sideState.id === key) sideState = { kind: "worker", id: got.key };
    saveCrew(got.crew);
  }

  /** The Model and Effort columns: for the chat's pick of an agent, or for one seat of the Swarm (`seat`: its row). */
  function buildModelAndEffort(agent, c, { seat = null } = {}) {
    const override = Boolean(seat);
    const ok = ready(agent);
    if (ok) ensureModels(agent, true);
    const list = ok ? state.lists.get(agent.id) : null;
    const allModels = list?.models || [];
    const pick = seat ? { model: seat.model, effort: seat.effort } : c.picks?.[agent?.id] || {};

    const scopeKey = `${seat ? `seat:${seat.key}:` : ""}${agent?.id || ""}`;
    if (findFor !== scopeKey) {
      findValue = "";
      findFor = scopeKey;
    }

    const checkedModel = override ? pick.model || "auto" : pick.model || agent?.model || "auto";
    const showFind = allModels.length > 8;
    const needle = showFind ? findValue.trim().toLowerCase() : "";
    const filteredModels = needle
      ? allModels.filter((m) => `${m.name} ${m.id} ${m.about || ""}`.toLowerCase().includes(needle))
      : allModels;

    let findInput = null;
    if (showFind) {
      findInput = el("input", {
        type: "text",
        class: "crew-find",
        placeholder: "Find a model",
        "aria-label": "Find a model",
        autocomplete: "off",
        spellcheck: "false",
        oninput: (event) => {
          findValue = event.currentTarget.value;
          redraw({ keepFind: true });
        },
      });
      findInput.value = findValue;
    }

    const modelRow = (id, label, on) =>
      el(
        "button",
        {
          type: "button",
          class: "crew-row",
          role: "menuitemradio",
          "aria-checked": String(on),
          "data-key": `model:${id}`,
          onclick: () => {
            if (seat) applySeat(seat.key, { model: id === "auto" ? "" : id });
            else saveCrew(setPick(crew(), agent.id, { model: id }));
          },
        },
        el("span", { class: "crew-name", title: label, text: label }),
        on ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
      );

    const modelBody = !agent
      ? [el("p", { class: "crew-quiet", text: "Pick an agent first." })]
      : !ok
        ? [el("p", { class: "crew-quiet", text: `${agent.name} is not ready.` })]
        : [
            findInput,
            modelRow("auto", "Auto", checkedModel === "auto"),
            ...filteredModels.map((m) => modelRow(m.id, m.name, checkedModel === m.id)),
            list?.error ? el("p", { class: "crew-quiet", text: list.error }) : null,
          ];

    const offer = offerFor(agent, pick.model, state.lists);
    const levels = offer.levels;
    const extras = ok && !override ? agent.extras || [] : [];
    const checkedEffort = override ? pick.effort || "auto" : checkedEffortFor(agent, pick, offer);

    const effortItems = [];
    if (ok && override) {
      const autoOn = checkedEffort === "auto";
      effortItems.push(
        el(
          "button",
          {
            type: "button",
            class: "crew-row",
            role: "menuitemradio",
            "aria-checked": String(autoOn),
            "data-key": "effort:auto",
            onclick: () => applySeat(seat.key, { effort: "" }),
          },
          el("span", { class: "crew-name", text: "Auto" }),
          autoOn ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
        ),
      );
    }
    if (ok && levels.length) {
      for (const lv of levels) {
        const label = levelName(lv);
        const on = checkedEffort === lv.id;
        effortItems.push(
          el(
            "button",
            {
              type: "button",
              class: "crew-row",
              role: "menuitemradio",
              "aria-checked": String(on),
              "data-key": `effort:${lv.id}`,
              title: lv.about || null,
              onclick: () => {
                if (seat) applySeat(seat.key, { effort: lv.id });
                else saveCrew(setPick(crew(), agent.id, { effort: lv.id }));
              },
            },
            el("span", { class: "crew-name", text: label }),
            on ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
          ),
        );
      }
    } else if (ok && !override && agent) {
      effortItems.push(el("p", { class: "crew-quiet", text: `Set by ${agent.name}` }));
    } else if (!ok && agent) {
      effortItems.push(el("p", { class: "crew-quiet", text: `${agent.name} is not ready.` }));
    }
    if (ok && extras.length) {
      for (const extra of extras) {
        if (isOnOffSwitch(extra)) {
          effortItems.push(
            el(
              "div",
              { class: "crew-switch-row", title: extra.about || null },
              el("span", { text: extra.name }),
              el(
                "button",
                {
                  type: "button",
                  class: "switch",
                  role: "switch",
                  "aria-checked": String(switchIn(c, agent, extra) === "on"),
                  "aria-label": extra.name,
                  onclick: () => toggleSwitch(agent, extra),
                },
                el("i"),
              ),
            ),
            // Under it, the agent's own: what a chat that never flipped the switch uses.
            el("button", {
              type: "button",
              class: "crew-default",
              "data-key": `default:${extra.id}`,
              title: `Every chat where you never flipped ${extra.name} follows this`,
              text: `Default: ${extra.value === "on" ? "On" : "Off"}`,
              onclick: () => void toggleDefault(agent, extra),
            }),
          );
        } else {
          effortItems.push(el("div", { class: "crew-head", text: extra.name }));
          for (const choice of extra.list || []) {
            const on = switchIn(c, agent, extra) === choice.id;
            effortItems.push(
              el(
                "button",
                {
                  type: "button",
                  class: "crew-row",
                  role: "menuitemradio",
                  "aria-checked": String(on),
                  "data-key": `extra:${extra.id}:${choice.id}`,
                  title: choice.about || null,
                  onclick: () => saveCrew(setPick(crew(), agent.id, { settings: { [extra.id]: choice.id } })),
                },
                el("span", { class: "crew-name", text: levelName(choice) }),
                on ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
              ),
            );
          }
          // Under them, as under a switch: what a chat without a pick of its own uses. A press makes the one that is
          // picked here the default for every such chat.
          const here = switchIn(c, agent, extra);
          const named = (id) => levelName((extra.list || []).find((choice) => choice.id === id) || { id });
          effortItems.push(
            el("button", {
              type: "button",
              class: "crew-default",
              "data-key": `default:${extra.id}`,
              disabled: here === extra.value ? "" : null,
              title: here === extra.value ? `Every chat where you never picked ${extra.name} follows this` : `Make ${named(here)} the default, for every chat where you never picked ${extra.name}`,
              text: here === extra.value ? `Default: ${named(extra.value)}` : `Default: ${named(extra.value)}. Make it ${named(here)}`,
              onclick: () => void setDefault(agent, extra, here),
            }),
          );
        }
      }
    }

    const modelCol = el("div", { class: "crew-col", "data-col": "model" }, el("div", { class: "crew-head", text: "Model" }), ...modelBody);
    const effortCol = el("div", { class: "crew-col", "data-col": "effort" }, el("div", { class: "crew-head", text: "Effort" }), ...effortItems);
    return { modelCol, effortCol };
  }

  function agentStatus(agent) {
    const limit = ready(agent) && agent.plan?.lines?.find(line=>Number.isFinite(line.left));
    return statusWord(agent.status,agent)+(limit ? " · "+remaining(limit) : "");
  }
  function usage(agent) {
    const rows = agent?.plan?.lines;
    return rows?.length ? el("div",{class:"pm-plan","aria-label":agent.name+" usage"},usageRows(el,rows)) : null;
  }
  function renderOne(c) {
    pop.setAttribute("aria-label", "Who answers");
    const list = agents();
    const active = state.agents.get(c.one) || null;
    const agentRows = list.map((agent) => {
      const off = !ready(agent);
      const on = agent.id === c.one;
      return el(
        "button",
        {
          type: "button",
          class: `crew-row crew-agent${off ? " is-off" : ""}`,
          role: "menuitemradio",
          "aria-checked": String(on),
          "data-key": `agent:${agent.id}`,
          onclick: () => {
            if (off) return;
            saveCrew(pickOne(crew(), agent.id));
          },
        },
        faceOf(agent.id, off),
        el("span", { class: "crew-who" }, el("b", { class: "crew-name", title: agent.name, text: agent.name }), el("small", { text: agentStatus(agent) })),
        off ? fixButton(agent, false) : on ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
      );
    });
    const agentCol = el("div", { class: "crew-col", "data-col": "agent" }, el("div", { class: "crew-head", text: "Agent" }), ...agentRows);
    const { modelCol, effortCol } = buildModelAndEffort(active, c);
    fill(body, el("div", { class: "crew-cols is-one" }, agentCol, modelCol, effortCol), usage(active));
  }

  function renderCompare(c) {
    const list = agents();
    if (compareAgent && state.agents.has(compareAgent)) {
      const agent = state.agents.get(compareAgent);
      pop.setAttribute("aria-label", agent.name);
      const { modelCol, effortCol } = buildModelAndEffort(agent, c);
      fill(
        body,
        el(
          "button",
          {
            type: "button",
            class: "crew-back",
            onclick: () => {
              compareAgent = "";
              redraw();
              body.querySelector(".crew-row")?.focus();
            },
          },
          icon("left", 12),
          el("span", { text: "Agents" }),
        ),
        el("div", { class: "crew-title" }, faceOf(agent.id, !ready(agent)), agent.name),
        el("div", { class: "crew-cols is-two" }, modelCol, effortCol),
        usage(agent),
      );
      return;
    }

    pop.setAttribute("aria-label", "Compare");
    const doTick = (agent) => {
      if (!ready(agent)) return;
      const next = tick(crew(), agent.id, agents());
      if (!next) flash("One agent stays ticked");
      else saveCrew(next);
    };

    const rows = list.map((agent) => {
      const off = !ready(agent);
      const on = !off && c.compare.includes(agent.id);
      if (!off && !agent.modelLabel && (on || proven(agent))) ensureModels(agent, false);
      const line = modelLine(agent, c, state.lists);
      const meText = line || "Auto";
      return el(
        "div",
        {
          class: `crew-row crew-agent${off ? " is-off" : ""}`,
          role: "checkbox",
          "aria-checked": String(on),
          tabindex: off ? "-1" : "0",
          "data-agent": agent.id,
          "data-key": `compare:${agent.id}`,
          onclick: (event) => {
            if (off || event.target.closest(".crew-me, .crew-fix")) return;
            doTick(agent);
          },
          onkeydown: (event) => {
            if (off || event.target !== event.currentTarget) return;
            if (event.key === " " || event.key === "Enter") {
              event.preventDefault();
              doTick(agent);
            }
          },
        },
        el("span", { class: `crew-tick${on ? " is-on" : ""}` }, icon("check", 11)),
        faceOf(agent.id, off),
        el("span", { class: "crew-who" }, el("b", { class: "crew-name", title: agent.name, text: agent.name }), el("small", { text: agentStatus(agent) })),
        off
          ? fixButton(agent, false)
          : el(
              "button",
              {
                type: "button",
                class: "crew-me",
                "aria-expanded": "false",
                title: meText,
                onclick: (event) => {
                  event.stopPropagation();
                  compareAgent = agent.id;
                  redraw();
                  (body.querySelector('.crew-col .crew-row[aria-checked="true"]') || body.querySelector(".crew-row"))?.focus();
                },
              },
              el("span", { text: meText }),
              icon("down", 11),
            ),
      );
    });

    fill(
      body,
      el("div", { class: "crew-head" }, el("span", { text: "Compare" }), el("span", { text: "Model · effort" })),
      ...rows,
      el(
        "div",
        { class: "crew-foot" },
        el("button", {
          type: "button",
          class: "crew-btn",
          id: "crew-pick-all",
          text: "Pick all",
          onclick: () => saveCrew(tickAll(crew(), agents())),
        }),
      ),
    );
  }

  function sideTriggerHandlers(targetState) {
    const key = sideKeyOf(targetState);
    return {
      onpointerdown: () => {
        sideWasKey = sideIsOpen() && sideKeyOf(sideState) === key ? key : "";
      },
      onclick: (event) => {
        event.stopPropagation();
        if (sideWasKey === key) {
          sideWasKey = "";
          return;
        }
        sideWasKey = "";
        if (sideIsOpen() && sideKeyOf(sideState) === key) {
          closeSide();
          return;
        }
        openSide(targetState);
      },
    };
  }

  async function saveNewCombo(name) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const cur = crew();
    const bodyData = bodyOf(cur, agents());
    naming = false;
    comboDraft = "";
    try {
      const res = await api("/api/swarms", { name: trimmed, lead: cur.lead, workers: null, workerConfig: bodyData.workerConfig, extraSeats: bodyData.extraSeats });
      if (Array.isArray(res?.combos)) state.combos = res.combos;
      const created = res?.combo || (state.combos || []).find((x) => x.name === trimmed);
      if (created) saveCrew(applyCombo(crew(), created, agents()));
      else redraw();
      flash("Combo saved");
    } catch (err) {
      flash(err.message);
      redraw();
    }
  }

  /** Every model, under the app it runs in: for the lead, and for one more seat. `checked`: { agent, model }. */
  function buildChooser({ scope, checked = null, onPick }) {
    if (findFor !== scope) {
      findValue = "";
      findFor = scope;
    }
    const needle = findValue.trim().toLowerCase();
    const input = el("input", {
      type: "text",
      class: "crew-find",
      "data-pick": "first",
      placeholder: "Find a model",
      "aria-label": "Find a model",
      autocomplete: "off",
      spellcheck: "false",
      oninput: (event) => {
        findValue = event.currentTarget.value;
        redraw({ keepFind: true });
      },
    });
    input.value = findValue;
    const out = [input];
    for (const agent of agents()) {
      const ok = ready(agent);
      if (ok) ensureModels(agent, false);
      const offered = ok ? [{ id: "auto", name: "Auto" }, ...(state.lists.get(agent.id)?.models || [])] : [];
      const shown = needle ? offered.filter((m) => `${m.name} ${m.id} ${agent.name}`.toLowerCase().includes(needle)) : offered;
      if (needle && !shown.length) continue;
      out.push(
        el(
          "div",
          { class: `crew-from${ok ? "" : " is-off"}`, "data-from": agent.id },
          faceOf(agent.id, !ok),
          el("span", { class: "crew-from-name", text: agent.name }),
          ok ? null : el("span", { class: "crew-why", text: statusWord(agent.status, agent) }),
          ok ? null : fixButton(agent, true),
        ),
      );
      for (const m of shown) {
        const on = Boolean(checked) && checked.agent === agent.id && checked.model === m.id;
        out.push(
          el(
            "button",
            { type: "button", class: "crew-row crew-pick", role: "menuitemradio", "aria-checked": String(on), "data-key": `from:${agent.id}:${m.id}`, onclick: () => onPick(agent, m.id) },
            el("span", { class: "crew-name", title: m.name, text: m.name }),
            on ? el("span", { class: "crew-check" }, icon("check", 14)) : null,
          ),
        );
      }
    }
    if (out.length === 1) out.push(el("p", { class: "crew-quiet", text: "No model by that name." }));
    return out;
  }

  function renderSwarm(c) {
    pop.setAttribute("aria-label", "Swarm crew");
    const list = agents();
    const combos = state.combos || [];
    const activeCombo = comboOf(c, combos, list);
    const leadAgent = state.agents.get(c.lead) || null;
    const leadOk = ready(leadAgent);
    if (leadOk && !leadAgent.modelLabel) ensureModels(leadAgent, false);
    // The lead is named by its model, then by the app it runs in: "Fable 5.2 · Claude".
    const leadModel = leadOk ? modelNameFor(leadAgent, c, state.lists) || "Auto" : "";
    const leadEffort = leadOk ? effortNameFor(leadAgent, c, state.lists) : "";
    const leadHasMore = leadOk && Boolean(leadEffort || (leadAgent.extras || []).length);

    const comboChips = combos.map((combo) => {
      const active = activeCombo?.id === combo.id;
      return el(
        "button",
        {
          type: "button",
          class: "crew-combo",
          "aria-pressed": String(active),
          "data-combo": combo.id,
          onclick: () => saveCrew(applyCombo(crew(), combo, agents())),
        },
        active ? icon("check", 12) : null,
        el("span", { text: combo.name }),
      );
    });

    let nameField = null;
    if (naming) {
      const input = el("input", {
        type: "text",
        class: "crew-combo-name",
        placeholder: "Name this combo",
        "aria-label": "Name this combo",
        autocomplete: "off",
        spellcheck: "false",
        oninput: (event) => {
          comboDraft = event.currentTarget.value;
        },
        onkeydown: (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            naming = false;
            comboDraft = "";
            redraw();
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            void saveNewCombo(event.currentTarget.value);
          }
        },
      });
      input.value = comboDraft;
      nameField = el("div", { class: "crew-combo-wrap" }, input);
    }

    const openKey = sideIsOpen() ? sideKeyOf(sideState) : "";

    const leadRow = el(
      "div",
      { class: "crew-lead" },
      leadAgent ? faceOf(leadAgent.id, !leadOk) : null,
      el(
        "button",
        {
          type: "button",
          class: "crew-me crew-lead-pick",
          id: "crew-lead-pick",
          "aria-haspopup": "dialog",
          "aria-expanded": String(openKey === "leadpick"),
          title: leadOk ? `${leadModel} · ${leadAgent.name}` : null,
          ...sideTriggerHandlers({ kind: "leadpick" }),
        },
        leadOk ? el("span", {}, leadModel, el("i", { class: "crew-soft", text: ` · ${leadAgent.name}` })) : el("span", { text: leadAgent?.name || c.lead }),
        icon("down", 11),
      ),
      el("span", { class: "crew-grow" }),
      leadOk
        ? leadHasMore
          ? el(
              "button",
              {
                type: "button",
                class: "crew-me",
                id: "crew-lead-effort",
                "aria-expanded": String(openKey === "lead"),
                title: leadEffort || "Effort",
                ...sideTriggerHandlers({ kind: "lead" }),
              },
              el("span", { text: leadEffort || "Effort" }),
              icon("down", 11),
            )
          : null
        : [
            leadAgent ? el("span", { class: "crew-why", text: statusWord(leadAgent.status, leadAgent) }) : null,
            leadAgent ? fixButton(leadAgent, true) : null,
          ],
    );

    // A row per seat: one model of one app. An app's own row first (at ×0 it only names the app), then its extra seats.
    const workerRows = seatRows(c, list).map((row) => {
      const agent = state.agents.get(row.agent);
      if (!ready(agent)) {
        return el(
          "div",
          { class: "crew-wrow is-off", "data-worker": row.key },
          faceOf(agent.id, true),
          el("span", { class: "crew-nm", title: agent.name, text: agent.name }),
          el("span", { class: "crew-why", text: statusWord(agent.status, agent) }),
          el("span", { class: "crew-ovr" }, fixButton(agent, true)),
        );
      }
      const n = row.count;
      if (row.model && !state.lists.has(agent.id)) ensureModels(agent, false);
      const model = seatModel(agent, row.model, state.lists);
      const named = n > 0 ? `${model} · ${agent.name}` : agent.name;
      const work = seatWork(agent, row, state.lists);
      return el(
        "div",
        { class: `crew-wrow${row.base ? "" : " is-extra"}`, "data-worker": row.key, "data-from": row.agent },
        faceOf(agent.id, false),
        n > 0 ? el("span", { class: "crew-nm", title: named }, model, el("i", { class: "crew-soft", text: ` · ${agent.name}` })) : el("span", { class: "crew-nm", title: named, text: named }),
        el(
          "span",
          {
            class: "crew-dots",
            role: "slider",
            tabindex: "0",
            "aria-label": `How many ${named} work at once`,
            title: `How many ${named} work at once`,
            "aria-valuemin": "0",
            "aria-valuemax": "4",
            "aria-valuenow": String(n),
            "data-worker": row.key,
            onkeydown: (event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              event.stopPropagation();
              const cur = seatRows(crew(), agents()).find((one) => one.key === row.key)?.count || 0;
              saveCrew(setSeatCount(crew(), row.key, event.key === "ArrowRight" ? cur + 1 : cur - 1));
            },
          },
          ...[1, 2, 3, 4].map((k) =>
            el("span", {
              class: `crew-dot${k <= n ? " is-on" : ""}`,
              "data-k": String(k),
              onclick: (event) => {
                event.stopPropagation();
                saveCrew(seatDotClick(crew(), row.key, k));
              },
            }),
          ),
        ),
        el("span", { class: "crew-cnt", text: n ? `×${n}` : "" }),
        el(
          "span",
          { class: "crew-ovr" },
          n > 0
            ? el(
                "button",
                {
                  type: "button",
                  class: "crew-me",
                  "aria-expanded": String(openKey === `worker:${row.key}`),
                  title: work,
                  ...sideTriggerHandlers({ kind: "worker", id: row.key }),
                },
                el("span", { text: work }),
                icon("down", 11),
              )
            : null,
        ),
      );
    });

    fill(
      body,
      el(
        "div",
        { class: "crew-sec" },
        el(
          "div",
          { class: "crew-head" },
          el("span", { text: "Combos" }),
          el("button", {
            type: "button",
            class: "crew-btn",
            id: "crew-combo-save",
            text: "Save",
            onclick: () => {
              naming = !naming;
              comboDraft = "";
              redraw();
              if (naming) body.querySelector(".crew-combo-name")?.focus();
            },
          }),
        ),
        el("div", { class: "crew-combos" }, ...comboChips),
        nameField,
      ),
      el("div", { class: "crew-sec" }, el("div", { class: "crew-head" }, el("span", { text: "Lead" })), leadRow, usage(leadAgent)),
      el(
        "div",
        { class: "crew-sec" },
        el(
          "div",
          { class: "crew-head" },
          el("span", { text: "Workers" }),
          el("span", { class: "crew-head-r" }, el("span", { class: "crew-head-how", text: "How many" }), el("span", { class: "crew-head-me", text: "Role · effort" })),
        ),
        ...workerRows,
        // One more model at work: of any app, the lead's own too.
        el(
          "button",
          { type: "button", class: "crew-add", id: "crew-seat-add", "aria-haspopup": "dialog", "aria-expanded": String(openKey === "add"), ...sideTriggerHandlers({ kind: "add" }) },
          icon("plus", 12),
          el("span", { text: "Add a model" }),
        ),
      ),
    );
  }

  function renderSide(c) {
    if (!sideState || c.mode !== "swarm") {
      closeSide();
      return false;
    }
    side.setAttribute("role", "dialog");

    if (sideState.kind === "leadpick") {
      side.setAttribute("aria-label", "Lead");
      const lead = state.agents.get(c.lead);
      const checked = { agent: c.lead, model: c.picks?.[c.lead]?.model || lead?.model || "auto" };
      const onPick = (agent, id) => {
        const next = setPick(setLead(crew(), agent.id), agent.id, { model: id });
        closeSide();
        saveCrew(next);
        body.querySelector("#crew-lead-pick")?.focus();
      };
      fill(side, el("div", { class: "crew-title", text: "Lead" }), ...buildChooser({ scope: "choose:lead", checked, onPick }));
      return true;
    }

    if (sideState.kind === "add") {
      side.setAttribute("aria-label", "Add a model");
      const onPick = (agent, id) => {
        const got = addSeat(crew(), agent.id, id === "auto" ? "" : id);
        if (got.full) return void flash("Twelve extra models at most");
        closeSide();
        if (got.same) flash("That model already works here");
        else saveCrew(got.crew);
        (seatRow(got.key)?.querySelector(".crew-dots") || body.querySelector("#crew-seat-add"))?.focus();
      };
      fill(side, el("div", { class: "crew-title", text: "Add a model" }), ...buildChooser({ scope: "choose:add", onPick }));
      return true;
    }

    if (sideState.kind === "lead") {
      const agent = state.agents.get(c.lead);
      if (!agent || !ready(agent)) {
        closeSide();
        return false;
      }
      const title = `${agent.name} leads`;
      side.setAttribute("aria-label", title);
      const { effortCol } = buildModelAndEffort(agent, c);
      fill(side, el("div", { class: "crew-title" }, faceOf(agent.id, false), title), el("div", { class: "crew-cols is-solo" }, effortCol), usage(agent));
      return true;
    }

    // One seat: what it is for, its model and its effort.
    const row = seatRows(c, agents()).find((one) => one.key === sideState.id);
    const agent = row ? state.agents.get(row.agent) : null;
    if (!row || !agent || !ready(agent) || row.count <= 0) {
      closeSide();
      return false;
    }
    const title = `${seatModel(agent, row.model, state.lists)} · ${agent.name} ×${row.count}`;
    side.setAttribute("aria-label", title);
    const { modelCol, effortCol } = buildModelAndEffort(agent, c, { seat: row });
    const offered = row.role && !ROLES.includes(row.role) ? [...ROLES, row.role] : ROLES;
    const roles = el(
      "div",
      { class: "crew-roles", role: "radiogroup", "aria-label": "Role" },
      ...["", ...offered].map((role) => {
        const on = (row.role || "") === role;
        return el(
          "button",
          { type: "button", class: "crew-role", role: "radio", "aria-checked": String(on), "data-role": role || "any", onclick: () => applySeat(row.key, { role }) },
          on ? icon("check", 12) : null,
          el("span", { text: role || "Any work" }),
        );
      }),
    );
    fill(side, el("div", { class: "crew-title" }, faceOf(agent.id, false), title), el("div", { class: "crew-head", text: "Role" }), roles, el("div", { class: "crew-cols is-two" }, modelCol, effortCol), usage(agent));
    return true;
  }

  function closeSide() {
    sideState = null;
    if (sideIsOpen()) side.hidePopover();
    syncSideExpanded();
    place();
  }

  function openSide(nextState) {
    sideState = nextState;
    if (!renderSide(crew())) return;
    if (!sideIsOpen()) side.showPopover();
    syncSideExpanded();
    place();
    const firstCol = side.querySelector(".crew-col") || side;
    (firstCol.querySelector('.crew-row[aria-checked="true"]') || firstCol.querySelector(".crew-row:not(.is-off)") || firstCol.querySelector(".crew-row"))?.focus();
  }

  function redraw({ keepFind = false } = {}) {
    if (!isOpen()) return;
    const c = crew();
    const activeEl = document.activeElement;
    const inSide = side.contains(activeEl);
    const wasFind = keepFind || (pop.contains(activeEl) && activeEl.matches(".crew-find"));
    const wasComboName = pop.contains(activeEl) && activeEl.matches(".crew-combo-name");
    const caret = (wasFind || wasComboName) && activeEl ? [activeEl.selectionStart, activeEl.selectionEnd] : null;
    const heldDots = !wasFind && !wasComboName && body.contains(activeEl) && activeEl.matches(".crew-dots") ? activeEl.dataset.worker || "" : "";
    const heldRole = !wasFind && !wasComboName && side.contains(activeEl) && activeEl.matches(".crew-role") ? activeEl.dataset.role || "" : "";
    const heldKey = !wasFind && !wasComboName && !heldDots && !heldRole && pop.contains(activeEl) ? activeEl.dataset.key || "" : "";

    if (c.mode !== "swarm" && sideIsOpen()) {
      sideState = null;
      side.hidePopover();
    }

    if (c.mode === "one") renderOne(c);
    else if (c.mode === "compare") renderCompare(c);
    else renderSwarm(c);

    if (sideIsOpen() && sideState) {
      if (renderSide(c)) syncSideExpanded();
    }

    const focusRoot = inSide && sideIsOpen() ? side : body;
    if (wasFind) {
      const nextFind = focusRoot.querySelector(".crew-find") || pop.querySelector(".crew-find");
      if (nextFind) {
        nextFind.focus();
        if (caret && caret[0] !== null) nextFind.setSelectionRange(caret[0], caret[1]);
      }
    } else if (wasComboName) {
      const nextName = body.querySelector(".crew-combo-name");
      if (nextName) {
        nextName.focus();
        if (caret && caret[0] !== null) nextName.setSelectionRange(caret[0], caret[1]);
      }
    } else if (heldDots) {
      // An extra seat set to ×0 is gone: the way to add one takes the focus.
      (seatRow(heldDots)?.querySelector(".crew-dots") || body.querySelector("#crew-seat-add"))?.focus();
    } else if (heldRole) {
      [...side.querySelectorAll(".crew-role")].find((chip) => chip.dataset.role === heldRole)?.focus();
    } else if (heldKey) {
      [...focusRoot.querySelectorAll(".crew-row")].find((r) => r.dataset.key === heldKey)?.focus();
    }

    place();
  }

  function close() {
    compareAgent = "";
    sideState = null;
    naming = false;
    comboDraft = "";
    if (sideIsOpen()) side.hidePopover();
    if (isOpen()) pop.hidePopover();
  }

  function open(anchor) {
    anchorEl = anchor;
    compareAgent = "";
    sideState = null;
    naming = false;
    comboDraft = "";
    findValue = "";
    findFor = "";
    if (sideIsOpen()) side.hidePopover();
    const c = crew();
    if (c.mode === "one") renderOne(c);
    else if (c.mode === "compare") renderCompare(c);
    else renderSwarm(c);
    pop.showPopover();
    // The plan endpoint asks each supported agent for current limits. Subsequent
    // reports arrive on the same agent stream as model and effort changes.
    void api("/api/plans").catch(() => {});
    if (anchor?.isConnected) {
      place();
      anchor.setAttribute("aria-expanded", "true");
    }
    const firstCol = body.querySelector(".crew-col") || body;
    (
      firstCol.querySelector('.crew-row[aria-checked="true"]') ||
      firstCol.querySelector(".crew-row:not(.is-off)") ||
      firstCol.querySelector(".crew-row") ||
      body.querySelector(".crew-combo") ||
      body.querySelector("#crew-lead-pick")
    )?.focus();
  }

  pop.addEventListener("toggle", () => {
    const openNow = isOpen();
    anchorEl?.setAttribute("aria-expanded", String(openNow));
    if (!openNow) {
      compareAgent = "";
      sideState = null;
      naming = false;
      comboDraft = "";
    }
  });

  side.addEventListener("toggle", () => {
    if (sideIsOpen()) return;
    sideState = null;
    syncSideExpanded();
    place();
  });

  pop.addEventListener("keydown", (event) => {
    if (event.target.closest(".crew-dots") || event.target.matches(".crew-combo-name")) return;
    const root = event.target.closest("#crew-side") || body;
    const inFind = event.target.matches(".crew-find");
    const col = event.target.closest(".crew-col");
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !inFind && col) {
      const cols = [...root.querySelectorAll(".crew-col")];
      const next = cols[cols.indexOf(col) + (event.key === "ArrowRight" ? 1 : -1)];
      const target = next?.querySelector('.crew-row[aria-checked="true"]') || next?.querySelector(".crew-row");
      if (!target) return;
      event.preventDefault();
      return void target.focus();
    }
    const scope = col || root;
    const rows = [...scope.querySelectorAll(".crew-row")].filter((r) => r.tabIndex >= 0);
    if (!rows.length) return;
    if (event.key === "Enter" && inFind) {
      event.preventDefault();
      return void (event.target.dataset.pick === "first" ? rows[0] : rows[1] || rows[0])?.click();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const at = rows.indexOf(document.activeElement);
    if (at < 0) return void rows[event.key === "ArrowDown" ? 0 : rows.length - 1]?.focus();
    rows[(at + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length]?.focus();
  });

  window.addEventListener("resize", () => place());

  return { open, close, isOpen, redraw, onAgent, watchList, forgetLists };
}
