import { MODES, ready, proven, crewOf, recipients as crewRecipients, switchMode, pickOne, tick, tickAll, workersOf, comboOf, bodyOf, lastOf } from "/ui/crew.js";
import { modelLine, statusWord } from "/ui/crew-picker.js";
import { placeOver } from "/ui/place.js";

const andList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const MODE_NAMES = { one: "One", compare: "Compare", swarm: "Swarm" };
const MODE_KEYS = { one: "⌥⌘1", compare: "⌥⌘2", swarm: "⌥⌘3" };

/** The prompt box: switch, crew chip, ⊕ menu, mic, Send's four states, one line over an empty chat, and ⌥ hold. */
export function createBox(ctx) {
  const {
    $,
    el,
    fill,
    icon,
    api,
    state,
    prefs,
    savePrefs,
    currentRoom,
    turnsIn,
    nameOf,
    mark,
    flash,
    input,
    grow,
    send,
    stop,
    writeTodo,
    voice,
    plus,
    keys,
    noteBlindAgents,
    stickSoon,
    openMenu,
    setPanel,
    fixAgent,
    crewPicker,
    onCrewChange,
    hasFiles = () => false,
    clearDraft = () => {},
  } = ctx;

  const desk = $("#desk");
  const deskIn = $("#desk .desk-in");
  const radiance = $("#radiance");
  const sendBtn = $("#send");
  const plusBtn = $("#box-plus");
  const modesEl = $("#crew-modes");
  const foldBtn = $("#crew-fold");
  const chipBtn = $("#crew-chip");

  let altHeld = false;
  let chipWasOpen = false;
  const kept = new Map(); // roomId -> the body this page saved last (keeps fields an older server drops)
  const saveTimers = new Map(); // roomId -> timer
  const pendingSaves = new Map(); // roomId -> the body its timer will save
  const askedLists = new Set(); // agent ids read once, until the page drops every list (forgetLists)

  // In a real window :focus-within lights the halo. The class is for the hidden check window, where focus events
  // still fire: focusin adds it, and here it is only ever taken away, so an answer that lands while the window is
  // in the background never lights the halo of a box nobody looks at.
  const syncFocus = () => {
    if (radiance && !radiance.contains(document.activeElement)) radiance.classList.remove("is-focused");
  };
  radiance?.addEventListener("focusin", () => radiance.classList.add("is-focused"));
  radiance?.addEventListener("focusout", (event) => {
    if (!radiance.contains(event.relatedTarget)) radiance.classList.remove("is-focused");
  });

  if (plusBtn) {
    fill(plusBtn, icon("plus", 16));
    // As with the chip: a click on ⊕ while its menu is open closes it. The menu's light dismiss has already
    // closed it by the time the click comes, so the click must not open it again.
    let plusWasOpen = false;
    plusBtn.addEventListener("pointerdown", () => {
      plusWasOpen = plus.isOpen();
    });
    plusBtn.addEventListener("click", () => {
      if (plusWasOpen) {
        plusWasOpen = false;
        return;
      }
      plus.open(plusBtn);
    });
  }

  const agents = () => [...state.agents.values()];
  const crew = () => {
    const room=currentRoom() || {};
    const value=crewOf(room,agents(),kept.get(state.roomId)||{});
    if(ctx.desktopLive && !room.count && !room.mode && !kept.has(state.roomId) &&
        value.mode==="compare" && value.compare.length<2) return switchMode(value,"one",agents());
    return value;
  };
  const recipients = () => crewRecipients(crew(), agents());
  const working = () => Boolean(state.roomId && turnsIn(state.roomId).length > 0);
  const hasMessages = () => {
    const room = currentRoom();
    return Boolean((room?.count || 0) > 0 || state.messages.length > 0);
  };

  function faceOf(id, off = false) {
    const node = mark(id, off);
    node.dataset.agent = id;
    return node;
  }

  function keepCrew(roomId, next) {
    if (roomId && next) kept.set(roomId, bodyOf(next, agents()));
  }

  /** The page dropped every list of models (it loaded again after the server came back): read each again. */
  function forgetLists() {
    askedLists.clear();
  }

  function listModels(agent) {
    if (!agent || !ready(agent) || askedLists.has(agent.id)) return;
    // Reading the list starts the agent's program. Nothing is started behind the welcome, and one that nobody can
    // tell about waits for your first question, or for you to open its list.
    if (state.welcomed === false || !proven(agent)) return;
    const c = crew();
    const hasPick = Boolean(c.picks?.[agent.id]?.model);
    if (!hasPick && agent.modelLabel) return;
    askedLists.add(agent.id);
    api(`/api/agents/${agent.id}/models`)
      .then((got) => {
        state.lists.set(agent.id, got);
        crewPicker?.()?.watchList(agent.id);
        render();
      })
      .catch(() => {});
  }

  function saveCrew(next) {
    const room = currentRoom();
    if (!room || !next) return;
    const list = agents();
    const body = bodyOf(next, list);
    kept.set(room.id, body); // what was saved, not the whole crew: a setup never saved must not count as saved
    Object.assign(room, body);
    prefs.crew = lastOf(next);
    savePrefs();
    clearTimeout(saveTimers.get(room.id));
    const id = room.id;
    pendingSaves.set(id, body);
    saveTimers.set(
      id,
      setTimeout(() => {
        flushCrew(id).catch((err) => flash(err.message));
      }, 300),
    );
    render();
    onCrewChange?.();
  }

  /** Saves this chat's waiting crew change now, so a message sent right after a switch goes out with the new crew. */
  function flushCrew(id) {
    clearTimeout(saveTimers.get(id));
    saveTimers.delete(id);
    const body = pendingSaves.get(id);
    if (!body) return Promise.resolve();
    pendingSaves.delete(id);
    return api(`/api/rooms/${id}`, body);
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;
    const list = agents();
    if (mode === "swarm" && list.filter(ready).length < 2) {
      flash("Swarm needs two ready agents.");
      return;
    }
    const c = crew();
    const next = switchMode(c, mode, list);
    if (next !== c) saveCrew(next);
    else render();
    const picker = crewPicker?.();
    if (picker?.isOpen()) picker.redraw();
    else if (ctx.desktopLive && mode==="compare" && recipients().length<2) openCrew();
  }

  function openCrew() {
    crewPicker?.()?.open(chipBtn);
  }

  function pickByAgent(agent) {
    if (!agent) return;
    if (!ready(agent)) return fixAgent(agent);
    const c = crew();
    if (c.mode === "one") {
      saveCrew(pickOne(c, agent.id));
    } else if (c.mode === "compare") {
      const next = tick(c, agent.id, agents());
      if (!next) flash("One agent stays ticked");
      else saveCrew(next);
    } else {
      openCrew();
    }
  }

  if (chipBtn) {
    chipBtn.addEventListener("pointerdown", () => {
      chipWasOpen = Boolean(crewPicker?.()?.isOpen());
    });
    chipBtn.addEventListener("click", () => {
      if (chipWasOpen) {
        chipWasOpen = false;
        return;
      }
      openCrew();
    });
  }

  if (foldBtn) {
    foldBtn.addEventListener("click", () => {
      const c = crew();
      const canSwarm = agents().filter(ready).length >= 2;
      openMenu(
        foldBtn,
        MODES.map((m) => ({
          label: MODE_NAMES[m],
          key: MODE_KEYS[m],
          on: c.mode === m,
          disabled: m === "swarm" && !canSwarm,
          run: () => setMode(m),
        })),
        { place: placeOver },
      );
    });
  }

  async function stopHere() {
    if (await stop()) flash("Stopped"); // a stop that failed has already said why
  }

  function renderModes(c) {
    const canSwarm = agents().filter(ready).length >= 2;
    if (modesEl) {
      fill(
        modesEl,
        MODES.map((m) =>
          el("button", {
            type: "button",
            class: "crew-mode",
            role: "radio",
            "data-mode": m,
            "aria-checked": String(c.mode === m),
            disabled: m === "swarm" && !canSwarm ? true : null,
            title: m === "swarm" && !canSwarm ? "Swarm needs two ready agents." : `${MODE_NAMES[m]}  ${MODE_KEYS[m]}`,
            text: MODE_NAMES[m],
            onclick: () => setMode(m),
          }),
        ),
      );
    }
    if (foldBtn) {
      fill(foldBtn, el("span", { text: MODE_NAMES[c.mode] }), icon("down", 12));
      foldBtn.title = `${MODE_NAMES[c.mode]}  ${MODE_KEYS[c.mode]}`;
    }
  }

  function stackedFaces(ids) {
    const shown = ids.slice(0, 3);
    const rest = ids.length - shown.length;
    return el(
      "span",
      { class: "crew-faces" },
      ...shown.map((id) => faceOf(id, !ready(state.agents.get(id)))),
      rest > 0 ? el("span", { class: "crew-more", text: `+${rest}` }) : null,
    );
  }

  function renderChip(c) {
    if (!chipBtn) return;
    const list = agents();
    const rec = recipients();
    if (c.mode === "one") {
      const agent = state.agents.get(c.one);
      const ok = ready(agent);
      if (ok) listModels(agent);
      const tail = ok ? modelLine(agent, c, state.lists) : statusWord(agent?.status, agent);
      const limit = ok && agent.plan?.lines?.find(line => Number.isFinite(line.left));
      chipBtn.classList.toggle("is-off", !ok);
      fill(
        chipBtn,
        agent ? faceOf(agent.id, !ok) : null,
        el(
          "span",
          { class: "crew-txt" },
          el("b", { text: agent ? agent.name : "Pick an agent" }),
          tail ? el("span", { class: "crew-soft", text: ` · ${tail}` }) : null,
          limit ? el("span", { class:"pm-usage", title:limit.label, text:limit.left+"% left"+(limit.label && limit.label.length<14 ? " · "+limit.label : "") }) : null,
        ),
        icon("down", 12),
      );
      return;
    }

    if (c.mode === "compare") {
      const cmp = rec.length ? rec : c.compare;
      for (const id of cmp) listModels(state.agents.get(id));
      const label = cmp.length <= 3 ? cmp.map(nameOf).join(", ") : `${cmp.length} agents`;
      chipBtn.classList.toggle("is-off", !rec.length);
      fill(
        chipBtn,
        stackedFaces(cmp),
        el("span", { class: "crew-txt", text: label }),
        icon("down", 12),
      );
      return;
    }

    // Swarm
    const leadAgent = state.agents.get(c.lead);
    const leadOk = ready(leadAgent);
    if (leadOk) listModels(leadAgent);
    chipBtn.classList.toggle("is-off", !leadOk);
    if (!leadOk) {
      fill(
        chipBtn,
        leadAgent ? faceOf(leadAgent.id, true) : null,
        el(
          "span",
          { class: "crew-txt" },
          `${nameOf(c.lead)} leads`,
          el("span", { class: "crew-soft", text: ` · ${statusWord(leadAgent?.status, leadAgent)}` }),
        ),
        icon("down", 12),
      );
      return;
    }
    const ws = workersOf(c, list);
    const combo = comboOf(c, state.combos || [], list);
    if (combo) {
      fill(
        chipBtn,
        stackedFaces([...new Set([c.lead, ...ws.map((w) => w.id)])]), // the lead's own app can work too: one face
        el("span", { class: "crew-txt", text: combo.name }),
        icon("down", 12),
      );
      return;
    }
    const total = ws.reduce((sum, w) => sum + w.count, 0);
    fill(
      chipBtn,
      faceOf(c.lead, false),
      el("span", { class: "crew-txt" }, `${nameOf(c.lead)} leads`, el("span", { class: "crew-soft", text: " ·" })),
      ws.length ? stackedFaces(ws.map((w) => w.id)) : null,
      el("span", { class: "crew-txt crew-soft", text: `${total} ${total === 1 ? "worker" : "workers"}` }),
      icon("down", 12),
    );
  }

  function renderHero() {
    const empty = $("#stage").classList.contains("is-empty");
    const existing = deskIn.querySelector(":scope > .hero");
    if (empty) {
      if (!existing) deskIn.prepend(el("div", { class: "hero" }, el("h2", {}, "What's the ", el("span", { class: "px", text: "ask" }), "?")));
    } else if (existing) {
      existing.remove();
    }
  }

  function renderSend() {
    const c = crew();
    const rec = recipients();
    const cmp = c.mode === "compare" ? (rec.length ? rec : c.compare) : [];

    if (working()) {
      fill(sendBtn, icon("stop", 14), el("span", { text: "Stop" }));
      sendBtn.classList.remove("is-lit");
      sendBtn.classList.add("is-ink");
      sendBtn.title = "Stop  ⌘.";
    } else if (altHeld) {
      fill(sendBtn, el("span", { text: hasMessages() ? "Add note" : "Add to-do" }));
      sendBtn.classList.remove("is-lit");
      sendBtn.classList.add("is-ink");
      sendBtn.title = "⌥↵ Write it down";
    } else {
      const label = c.mode === "one" ? "Ask" : c.mode === "compare" ? (ctx.desktopLive && rec.length<2 ? "Pick agents" : `Ask ${cmp.length}`) : "Run";
      const lit = Boolean((input.value.trim() || hasFiles()) && rec.length > 0);
      fill(sendBtn, el("span", { text: label }), icon("up", 14));
      sendBtn.classList.toggle("is-lit", lit);
      sendBtn.classList.remove("is-ink");
      sendBtn.title = "↵ Ask · ⌥↵ Write it down";
    }

    input.placeholder = desk.classList.contains("is-drop")
      ? "Drop it to add it to your message"
      : c.mode === "one"
        ? `Ask ${nameOf(c.one)}`
        : c.mode === "compare"
          ? `Ask ${andList(cmp.map(nameOf))}`
          : `Give ${nameOf(c.lead)} the goal`;

    noteBlindAgents();
    stickSoon();
  }

  function render() {
    const c = crew();
    $("#stage").classList.toggle("is-one", c.mode !== "compare");
    radiance.classList.toggle("is-live", working());
    syncFocus();
    renderModes(c);
    renderChip(c);
    renderHero();
    voice.refresh();
    renderSend();
    if (crewPicker?.()?.isOpen()) crewPicker().redraw();
  }

  async function writeItDown() {
    const text = input.value.trim();
    if (!text) {
      flash(hasMessages() ? "Write the note first." : "Write the to-do first.");
      input.focus();
      return;
    }
    if (!hasMessages()) {
      if (await writeTodo(text)) {
        input.value = "";
        clearDraft();
        grow();
        renderSend();
        flash("Added to your to-dos");
      }
      input.focus();
      return;
    }
    if (await send({ note: true })) flash("Note added to this chat");
  }

  async function submit() {
    const text = input.value.trim();
    if (!text && !hasFiles()) {
      input.focus();
      return;
    }
    const rec = recipients();
    if(ctx.desktopLive && crew().mode==="compare" && rec.length<2) {
      flash("Choose two ready agents to compare, or switch to One.");
      openCrew();return;
    }
    if (!rec.length) {
      const c = crew();
      if (c.mode === "one") flash(`${nameOf(c.one)} is not ready. Pick another agent.`);
      else if (c.mode === "compare") flash("None of them is ready. Tick another agent.");
      else flash(`${nameOf(c.lead)} is not ready. Pick another lead.`);
      return;
    }
    await send();
  }

  function enter(event) {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    voice.stop({ discard: true }); // the words go now: a late result must not put them back
    if (event.altKey) return void writeItDown();
    void submit();
  }

  desk.addEventListener("submit", (event) => {
    event.preventDefault();
    if (working()) {
      voice.stop(); // Stop sends nothing: the words still to come stay in the box
      return void stopHere();
    }
    voice.stop({ discard: true });
    if (altHeld) return void writeItDown();
    void submit();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Alt" && !altHeld) {
      altHeld = true;
      renderSend();
    }
  });
  document.addEventListener("keyup", (event) => {
    if (event.key === "Alt" && altHeld) {
      altHeld = false;
      renderSend();
    }
  });
  window.addEventListener("blur", () => {
    radiance?.classList.remove("is-focused");
    if (altHeld) {
      altHeld = false;
      renderSend();
    }
  });

  const openPop = (id) => {
    const node = document.getElementById(id);
    return node?.matches(":popover-open") ? node : null;
  };

  keys.add({
    test: (event) => event.key === "Escape" && Boolean(openPop("crew-side") || openPop("crew") || openPop("plus-menu")),
    whileTyping: true,
    prevent: true,
    run: () => {
      const side = openPop("crew-side");
      if (side) return side.hidePopover();
      const crewPop = openPop("crew");
      if (crewPop) return crewPop.hidePopover();
      const plusPop = openPop("plus-menu");
      if (plusPop) return plusPop.hidePopover();
    },
  });

  keys.add({
    test: (event) => event.metaKey && !event.ctrlKey && !event.altKey && (event.code === "Period" || event.key === ".") && working(),
    whileTyping: true,
    run: () => void stopHere(),
  });

  keys.add({
    test: (event) => event.altKey && event.metaKey && !event.ctrlKey && /^Digit[123]$/.test(event.code),
    whileTyping: true,
    run: (event) => setMode(MODES[Number(event.code[5]) - 1]),
  });

  keys.add({
    test: (event) => event.altKey && !event.metaKey && !event.ctrlKey && /^Digit[0-6]$/.test(event.code),
    whileTyping: false,
    run: (event) => {
      const d = Number(event.code[5]);
      if (d === 0) {
        const c = crew();
        if (c.mode === "compare") saveCrew(tickAll(c, agents()));
        return;
      }
      pickByAgent(agents()[d - 1]);
    },
  });

  return { render, renderSend, enter, submit, writeItDown, recipients, working, crew, saveCrew, flushCrew, keepCrew, forgetLists, setMode, pickByAgent, openCrew };
}
