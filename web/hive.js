import { mediaURL } from "./ui/come-back.js";
import { createPersonalTools } from "/ui/personal-tools.js";
// Modular frontend controller for:
//   1. Liquid Glass Wallpaper engine (5 real photographic presets + custom upload + blur/dim)
//   2. Antigravity-style Swarm v2 orchestration:
//      - Composer pill beside the agent pill (1-click enable, shows stacked worker faces & dot count)
//      - Whisper-quiet 1-line status strip ONLY when runs or decisions exist
//      - Dedicated right-hand Swarm panel:
//        * Saved Swarm Combos (Full Crew, Research 3x, Build & Review + save custom combos)
//        * Lead selector & Turn off
//        * Per-worker parallel dot stepper (0..4 dots) + Model / Effort fine-tuning (Auto or pinned)
//        * Live Runs (with dot label & actual model) + read-first Shared Decisions
//   3. Shared Memory custom folder / Obsidian vault mounting
//   4. Studio assets from the current project and supported remote libraries
//
// Zero extra top-bar buttons, zero empty-chat forms, zero Socials/Feeds edits.

import { skyPhaseAt, watchSky } from "/ui/sky.js";

const PRESETS = [
  { id: "none", name: "System" },
  { id: "paint", name: "Paint" },
  { id: "sky", name: "Dynamic Sky" },
  { id: "dawn", name: "Dawn Mist" },
  { id: "dusk", name: "Dusk Horizon" },
  { id: "night", name: "Moonlit Night" },
  { id: "aurora", name: "Obsidian Aurora" },
  { id: "kyoto", name: "Kyoto Mist" },
  { id: "cobalt", name: "Midnight Cobalt" },
  { id: "sand", name: "Warm Sand" },
];

const SKY_LABELS = { dawn: "Dawn", day: "Day", night: "Night" };
const PROJECT_COLORS = ["#D97757", "#5B8DEF", "#34A874", "#9B7BEA", "#E5A93B", "#E05A6D"];

const KIND_LABELS = {
  decision: "Decision",
  finding: "Finding",
  plan: "Plan",
  blocker: "Blocker",
  artifact: "Artifact",
};

export function createHiveUI({ $, el, cls, fill, icon, api, prefs, savePrefs, state, currentRoom, projectOf, projectForTools, studioProject, assetBrowser, loadStudio, loadMemory, panelShell, setPanel, flash, nameOf, mark, usable, planWords, swarmLine, openCrew, copyText, openToolUi, proposeTool, openConnections, dispatchPrompt, upsertProject, openRoom, newChat, openChief, createProjectInline, setTab , partOn = () => true}) {
  const boards = new Map(); // roomId -> hive view
  let toolsList = [];
  let phoneState = { enabled: false, mode: "lan", url: "", lanIp: "", tailscale: { installed: false, ip: "" }, hasCloudflared: false, pair: null, devices: [] };
  let phoneBusy = false;
  let phoneCode = null; // the code to pair with, as this page was given it when it asked: it comes in no status and no event
  let vidState = { projectId: "", loading: false, rendering: false, videos: [], sounds: [], clips: [], aspect: "9:16", audioFile: "", audioVolume: 0.85, captions: [], title: "timeline-edit", result: null, error: "" };
  let addNoteOpen = false;
  let stopSky = null;

  function presetLabel(id) {
    if (id === "custom") return "Custom photo";
    if (id === "sky") return `Sky · ${SKY_LABELS[skyPhaseAt()] || "Auto"}`;
    return PRESETS.find((p) => p.id === id)?.name || "System";
  }

  function renderDoorRow(btn, icName, label, valueText, { dot = false } = {}) {
    if (!btn) return;
    fill(
      btn,
      el(
        "span",
        { class: "settings-row-left" },
        icon(icName, 14),
        dot ? el("span", { class: "swarm-dot", "aria-hidden": "true" }) : null,
        el("span", { text: label }),
      ),
      el("span", { class: "settings-row-right" }, el("small", { text: valueText }), icon("right", 12)),
    );
  }

  function renderLookDoor() {
    const btn = $("#look-open");
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.panel === "look"));
    renderDoorRow(btn, "canvas", "Wallpaper", presetLabel(prefs.wallpaper || "none"));
  }

  function renderSwarmDoor() {
    const btn = $("#swarm-open");
    const dot = $("#settings-dot");
    const room = currentRoom();
    const line = swarmLine ? swarmLine(room) : "Off";
    const active = Boolean(line && line !== "Off");
    if (dot) dot.hidden = !active;
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.panel === "swarm"));
    renderDoorRow(btn, "spark", "Swarm", active ? line : "Off", { dot: active });
  }

  // ---- Liquid Glass Wallpaper
  function ensureWallpaper() {
    let host = $("#wallpaper");
    if (!host) {
      host = el("div", { id: "wallpaper", class: "wallpaper", "aria-hidden": "true" }, el("div", { class: "wallpaper-layer", id: "wallpaper-layer" }), el("div", { class: "wallpaper-scrim" }));
      document.body.prepend(host);
    }
    return host;
  }

  function applyWallpaper() {
    ensureWallpaper();
    const wp = prefs.wallpaper || "none";
    const blur = Number.isFinite(Number(prefs.wpBlur)) ? Number(prefs.wpBlur) : 0;
    const dim = Number.isFinite(Number(prefs.wpDim)) ? Number(prefs.wpDim) : 16;
    document.documentElement.dataset.wallpaper = wp;
    if (wp === "sky") {
      document.documentElement.dataset.skyPhase = skyPhaseAt();
      if (!stopSky) stopSky = watchSky(applyWallpaper);
    } else {
      delete document.documentElement.dataset.skyPhase;
      if (stopSky) {
        stopSky();
        stopSky = null;
      }
    }
    document.documentElement.style.setProperty("--wp-blur", `${blur}px`);
    document.documentElement.style.setProperty("--wp-dim", (dim / 100).toFixed(2));
    const layer = $("#wallpaper-layer");
    if (layer) {
      if (wp === "custom") layer.style.backgroundImage = `url("${mediaURL("/api/wallpaper?v=" + (prefs.wpVersion || 1))}")`;
      else layer.style.backgroundImage = "";
    }
    renderLookDoor();
  }

  function setWallpaper(id) {
    prefs.wallpaper = id;
    savePrefs();
    applyWallpaper();
    if (state.panel === "look") renderLookPanel();
  }

  async function uploadWallpaper(file) {
    if (!file) return;
    try {
      const res = await fetch("/api/wallpaper", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not upload wallpaper.");
      prefs.wallpaper = "custom";
      prefs.wpVersion = data.ts || Date.now();
      savePrefs();
      applyWallpaper();
      if (state.panel === "look") renderLookPanel();
    } catch (err) {
      flash(err.message);
    }
  }

  function sliderStyle(value, max) {
    const pct = Math.max(0, Math.min(100, (value / max) * 100));
    return `background: linear-gradient(to right, var(--ink) 0%, var(--ink) ${pct}%, color-mix(in srgb, var(--ink) 16%, transparent) ${pct}%)`;
  }

  /** Every wallpaper as a tile, the one in use ticked. `after`: called when another was picked. */
  function wallpaperTiles(after = () => {}) {
    const swatch = (id, name, extraStyle = "") => {
      const active = (prefs.wallpaper || "none") === id;
      return el(
        "button",
        {
          type: "button",
          class: cls("wp-swatch", `is-${id}`),
          style: extraStyle || false,
          "aria-pressed": String(active),
          onclick: () => (setWallpaper(id), after()),
        },
        active ? el("span", { class: "wp-check", "aria-hidden": "true" }, icon("check", 11)) : null,
        el("span", { text: name }),
      );
    };
    return el(
      "div",
      { class: "wp-grid" },
      PRESETS.map((preset) => swatch(preset.id, preset.name)),
      prefs.wpVersion ? swatch("custom", "Custom photo", `background-image:url("${mediaURL("/api/wallpaper?v=" + prefs.wpVersion)}")`) : null,
    );
  }

  /** The button for a photo of your own, with the file field it opens. */
  function photoButton(after = () => {}) {
    const fileInput = el("input", {
      type: "file",
      accept: "image/png,image/jpeg,image/webp,image/gif",
      hidden: true,
      onchange: (event) => {
        const picked = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (picked) void uploadWallpaper(picked).then(after);
      },
    });
    return [fileInput, el("button", { type: "button", class: "btn", onclick: () => fileInput.click() }, icon("clip", 13), "Upload photo")];
  }

  function renderLookPanel() {
    const blur = Number.isFinite(Number(prefs.wpBlur)) ? Number(prefs.wpBlur) : 0;
    const dim = Number.isFinite(Number(prefs.wpDim)) ? Number(prefs.wpDim) : 16;
    const blurValue = el("b", { text: `${blur}px` });
    const dimValue = el("b", { text: `${dim}%` });

    panelShell(
      "Look & Glass",
      el(
        "div",
        { class: "field" },
        el("h3", { text: "Wallpaper" }),
        el("p", { class: "help", text: "Float translucent Liquid Glass panels over a calm horizon or your own photo." }),
        wallpaperTiles(),
        el(
          "div",
          { class: "row" },
          photoButton(),
          prefs.wpVersion
            ? el("button", {
                type: "button",
                class: "btn",
                text: "Remove",
                onclick: async () => {
                  await api("/api/wallpaper/clear", {}).catch(() => {});
                  delete prefs.wpVersion;
                  if (prefs.wallpaper === "custom") prefs.wallpaper = "none";
                  savePrefs();
                  applyWallpaper();
                  renderLookPanel();
                },
              })
            : null,
        ),
      ),
      el(
        "div",
        { class: "field" },
        el("h3", { text: "Atmosphere" }),
        el(
          "div",
          { class: "wp-sliders" },
          el(
            "label",
            { class: "wp-range" },
            el("div", { class: "wp-range-head" }, el("span", { text: "Background blur" }), blurValue),
            el("input", {
              type: "range",
              min: "0",
              max: "24",
              value: String(blur),
              style: sliderStyle(blur, 24),
              oninput: (event) => {
                prefs.wpBlur = Number(event.currentTarget.value);
                blurValue.textContent = `${prefs.wpBlur}px`;
                event.currentTarget.style.cssText = sliderStyle(prefs.wpBlur, 24);
                savePrefs();
                applyWallpaper();
              },
            }),
          ),
          el(
            "label",
            { class: "wp-range" },
            el("div", { class: "wp-range-head" }, el("span", { text: "Horizon dim" }), dimValue),
            el("input", {
              type: "range",
              min: "0",
              max: "65",
              value: String(dim),
              style: sliderStyle(dim, 65),
              oninput: (event) => {
                prefs.wpDim = Number(event.currentTarget.value);
                dimValue.textContent = `${prefs.wpDim}%`;
                event.currentTarget.style.cssText = sliderStyle(prefs.wpDim, 65);
                savePrefs();
                applyWallpaper();
              },
            }),
          ),
        ),
      ),
    );
  }

  // ---- 1-line live status strip (ONLY visible when workers or decisions exist!)
  function ensureHiveBar() {
    let bar = $("#hive-bar");
    if (!bar) {
      bar = el("section", { id: "hive-bar", class: "hive-bar", "aria-label": "Swarm activity", hidden: true });
      const thread = $("#thread");
      thread?.parentNode?.insertBefore(bar, thread);
    }
    return bar;
  }

  async function loadRoomHive(roomId) {
    if (!roomId) return;
    renderHiveBar(); // drop any previous chat's queued task immediately
    const previous = boards.get(roomId);
    const data = await api(`/api/rooms/${encodeURIComponent(roomId)}/hive`).catch(() => null);
    if (data && boards.get(roomId) === previous) boards.set(roomId, data);
    renderHiveBar();
    if (state.panel === "swarm") renderSwarmPanel();
  }

  function onHiveEvent(view) {
    if (!view?.room) return;
    boards.set(view.room, view);
    if (view.room === state.roomId) {
      renderHiveBar();
      if (state.panel === "swarm") renderSwarmPanel();
    }
  }

  function renderHiveBar() {
    renderSwarmDoor();
    const bar = ensureHiveBar();
    // Threads already show active runs. Waiting tasks have no turn in the thread yet.
    const room = currentRoom();
    const queued = boards.get(room?.id)?.delegations?.filter(d => d.status === "queued") || [];
    bar.hidden = !queued.length;
    $("#stage")?.classList.toggle("has-hive", Boolean(queued.length));
    if (!queued.length) return fill(bar);
    const next = queued[0];
    const label = (next.slotLabel || nameOf(next.agent)) + " · " + next.task;
    fill(bar, el("div", { class: "hive-head" },
      el("span", { class: "hive-badge", role: "status", text: queued.length + " queued" }),
      el("span", { class: "hive-summary", text: label, title: label }),
      el("button", { type: "button", class: "act", text: "Cancel", "aria-label": "Cancel queued task " + label,
        onclick: () => {
          if (state.roomId === room.id) void api(`/api/rooms/${room.id}/hive/cancel`, { id: next.id }).catch(err => flash(err.message));
        },
      }),
    ));
  }

  function legacyHiveBar() {
    const bar = ensureHiveBar();
    const room = currentRoom();
    if (!room) {
      bar.hidden = true;
      $("#stage")?.classList.remove("has-hive");
      return;
    }
    const board = boards.get(room.id) || { lead: room.lead || "", goal: "", entries: [], delegations: [], writeLock: null };
    const running = (board.delegations || []).filter((d) => d.status === "running");
    const done = (board.delegations || []).filter((d) => d.status === "done");
    const entries = board.entries || [];

    const hasActivity = Boolean(running.length || done.length || entries.length);
    bar.hidden = !hasActivity;
    $("#stage")?.classList.toggle("has-hive", hasActivity);
    if (!hasActivity) return;

    const badgeParts = [];
    if (running.length) badgeParts.push(`${running.length} running`);
    else if (done.length) badgeParts.push(`${done.length} ${done.length === 1 ? "worker" : "workers"}`);
    if (entries.length) badgeParts.push(`${entries.length} ${entries.length === 1 ? "decision" : "decisions"}`);

    const summary = running.length
      ? `${running[0].slotLabel || nameOf(running[0].agent)} · ${running[0].task}`
      : board.goal || entries.at(-1)?.title || `${nameOf(room.lead || board.lead)} completed delegation`;

    fill(
      bar,
      el(
        "button",
        {
          type: "button",
          class: "hive-head",
          onclick: () => setPanel(state.panel === "swarm" ? null : "swarm"),
        },
        el(
          "span",
          { class: "hive-badge" },
          running.length ? el("span", { class: "swarm-dot", "aria-hidden": "true" }) : icon("check", 12),
          badgeParts.join(" · "),
        ),
        el("span", { class: "hive-summary", text: summary }),
        el("span", { class: "hive-action" }, state.panel === "swarm" ? "Hide" : "Swarm", icon("right", 11)),
      ),
    );
  }

  // ---- Dedicated right-hand Swarm panel (Runs and Shared decisions)
  function renderSwarmPanel() {
    const room = currentRoom();
    if (!room) return;

    const board = boards.get(room.id) || { lead: room.lead || "", goal: "", entries: [], delegations: [], writeLock: null };
    const runs = (board.delegations || []).slice(-10).reverse();
    const entries = (board.entries || []).slice(-12).reverse();

    const noteInput = addNoteOpen
      ? el("input", {
          type: "text",
          class: "inline-input",
          placeholder: "Add a decision or constraint…",
          onkeydown: async (event) => {
            if (event.key !== "Enter" || !noteInput.value.trim()) return;
            event.preventDefault();
            const text = noteInput.value.trim();
            addNoteOpen = false;
            await api(`/api/rooms/${room.id}/hive/entry`, { title: text.slice(0, 72), body: text, kind: "decision" }).catch((err) => flash(err.message));
          },
        })
      : null;

    panelShell(
      "Swarm",
      el(
        "div",
        { class: "field" },
        el("h3", { text: "Runs" }),
        runs.length
          ? el(
              "ul",
              { class: "ctx" },
              runs.map((d) => {
                const who = d.slotLabel || d.agentName || nameOf(d.agent);
                const mdl = d.actualModel || d.requestedModel;
                const statusText = [mdl, d.mode, d.ms ? `${(d.ms / 1000).toFixed(1)}s` : d.status].filter(Boolean).join(" · ");
                return el(
                  "li",
                  { class: "ctx-row swarm-run-row" },
                  mark(d.agent),
                  el(
                    "div",
                    { class: "hive-item-main" },
                    el(
                      "div",
                      { class: "swarm-run-top" },
                      el("b", { text: who }),
                      el("span", { class: cls("swarm-run-state", d.status === "running" && "is-running", d.status === "done" && "is-done"), text: statusText }),
                    ),
                    el("p", { class: "swarm-run-body", text: d.status === "done" && d.summary ? d.summary.slice(0, 180) : d.error || d.task }),
                  ),
                  d.status === "running" || d.status === "queued"
                    ? el("button", { type: "button", class: "act", text: "Stop", onclick: () => void api(`/api/rooms/${room.id}/hive/cancel`, { id: d.id }).catch((err) => flash(err.message)) })
                    : null,
                );
              }),
            )
          : el("p", { class: "help", text: "Delegated worker runs appear here live once your Lead spawns them." }),
      ),
      el(
        "div",
        { class: "field" },
        el("h3", { text: "Shared decisions" }),
        entries.length
          ? el(
              "ul",
              { class: "ctx" },
              entries.map((entry) =>
                el(
                  "li",
                  { class: "ctx-row swarm-run-row" },
                  el(
                    "div",
                    { class: "hive-item-main", style: "grid-column: 1 / 3" },
                    el("div", { class: "swarm-run-top" }, el("b", { text: entry.title }), el("span", { class: "swarm-run-state", text: `${KIND_LABELS[entry.kind] || entry.kind} · ${entry.by}` })),
                    entry.body && entry.body !== entry.title ? el("p", { class: "swarm-run-body", text: entry.body }) : null,
                  ),
                  el("button", { type: "button", class: "icon-btn", "aria-label": "Remove note", onclick: () => void api(`/api/rooms/${room.id}/hive/remove`, { id: entry.id }).catch((err) => flash(err.message)) }, icon("x", 12)),
                ),
              ),
            )
          : el("p", { class: "help", text: "Decisions locked in by your Lead or workers appear here automatically." }),
        addNoteOpen
          ? el(
              "div",
              { class: "swarm-note-add" },
              noteInput,
              el("button", {
                type: "button",
                class: "btn",
                text: "Add",
                onclick: async () => {
                  if (!noteInput.value.trim()) return;
                  const text = noteInput.value.trim();
                  addNoteOpen = false;
                  await api(`/api/rooms/${room.id}/hive/entry`, { title: text.slice(0, 72), body: text, kind: "decision" }).catch((err) => flash(err.message));
                },
              }),
            )
          : el(
              "div",
              { class: "swarm-foot-row" },
              el("button", {
                type: "button",
                class: "link-btn",
                text: "+ Add constraint",
                onclick: () => {
                  addNoteOpen = true;
                  renderSwarmPanel();
                  $(".swarm-note-add input")?.focus();
                },
              }),
              entries.length
                ? el("button", { type: "button", class: "link-btn", text: "Clear", onclick: () => void api(`/api/rooms/${room.id}/hive/clear`, {}).catch((err) => flash(err.message)) })
                : null,
            ),
      ),
    );
  }

  // ---- Shared Memory custom folder / Obsidian vault mount control
  function mountMemoryControls(container) {
    if (!container || container.querySelector(".mem-mount-row")) return;
    const row = el(
      "div",
      { class: "mem-mount-row" },
      el(
        "button",
        {
          type: "button",
          class: "btn",
          title: "Mount an Obsidian vault or any local Markdown folder (read-only, recursive)",
          onclick: async () => {
            const picked = await api("/api/pick-folder", {}).catch((err) => ({ error: err.message }));
            if (picked.error) return flash(picked.error);
            if (!picked.folder) return;
            await api("/api/memory/mount", { folder: picked.folder }).catch((err) => flash(err.message));
            await loadMemory();
          },
        },
        icon("folder", 13),
        "Mount folder / Obsidian vault",
      ),
    );
    container.append(row);
  }

  // The project already aggregates files from every source. Only query a remote
  // library when it is chosen, and only copy a result on explicit request.
  function renderAssetsPanel() {
    const project = studioProject();
    if (!project) return panelShell("Assets", el("p", { class: "help", text: "Choose a project to browse its assets." }));
    const sources = el("select", { class: "asset-source", "aria-label": "Asset library" });
    const search = el("input", { class: "inline-input", type: "search", placeholder: "Search assets", "aria-label": "Search assets" });
    const results = el("div", { class: "asset-results" });
    const status = el("p", { class: "help", role: "status" });
    const attach = el("button", { type: "button", class: "btn", title: "Attach files to the Studio prompt", onclick: () => {
      setPanel(null);
      assetBrowser.attach();
    } }, icon("clip", 14), "Attach files");
    const refresh = el("button", { type: "button", class: "icon-btn", title: "Refresh library", "aria-label": "Refresh library", hidden: true, onclick: () => load(true) }, icon("again", 15));
    panelShell("Assets", el("div", { class: "asset-browser" },
      el("div", { class: "cloud-head" }, sources, attach, refresh), search, status, results));
    const active = () => results.isConnected && state.panel === "studio-library" && studioProject()?.id === project.id;
    const nameOfSource = (item) => assetBrowser.sources().find((s) => s.id === item.source)?.name || (item.room ? "Chat" : "Project");
    let request = 0;
    let remote = [];
    let note = "";
    const saving = new Set();
    const saved = new Set();
    const options = () => {
      const was = sources.value;
      const library = assetBrowser.sources().filter((s) => s.library ?? s.kind === "higgsfield");
      fill(sources, el("option", { value: "", text: "This project" }),
        library.map((s) => el("option", { value: s.id, text: s.name + (s.state === "ready" ? "" : " · Not connected") })));
      if (library.some((s) => s.id === was)) sources.value = was;
    };
    const localRow = (item) => el("button", {
      type: "button", class: "asset-row", onclick: () => {
        if (!active()) return;
        setPanel(null);
        assetBrowser.open(project, item);
      },
    },
      item.kind === "picture"
        ? el("img", { class: "asset-thumb", loading: "lazy", alt: "", src: assetBrowser.src(project, item) })
        : el("span", { class: "asset-thumb" }, icon(({ video: "film", sound: "sound" })[item.kind] || "doc", 18)),
      el("span", { class: "asset-info" },
        el("span", { text: item.name || item.kind, title: item.name }),
        el("small", { text: [nameOfSource(item), item.model || item.roomName].filter(Boolean).join(" · ") })),
      icon("right", 12));
    const cloudCard = (item) => {
      const source = sources.value;
      const key = JSON.stringify([source, item.id || item.url]);
      const action = el("button", {
        type: "button", class: "btn", disabled: saving.has(key) || saved.has(key),
        text: saved.has(key) ? "Saved" : saving.has(key) ? "Saving…" : "Save to project",
        onclick: async () => {
          if (!active() || sources.value !== source || saving.has(key) || saved.has(key)) return;
          saving.add(key);
          action.disabled = true;
          action.textContent = "Saving…";
          try {
            await api("/api/studio-library/pull", { project: project.id, source, id: item.id, url: item.url, prompt: item.prompt, kind: item.kind });
            saved.add(key);
            await loadStudio();
          } catch (err) {
            if (active() && sources.value === source) note = err.message;
          } finally {
            saving.delete(key);
            if (active() && sources.value === source) draw();
          }
        },
      });
      const media = item.kind === "video" ? el("video", { class: "cloud-media", src: item.url, muted: true, playsinline: true, preload: "metadata" })
        : item.kind === "sound" ? el("audio", { src: item.url, controls: true, preload: "none" })
        : el("img", { class: "cloud-media", src: item.url, alt: item.prompt || item.modelName, loading: "lazy" });
      return el("article", { class: "cloud-card" }, el("div", { class: "cloud-media-wrap" }, media),
        el("div", { class: "cloud-body" }, el("span", { class: "cloud-meta", text: item.modelName || item.kind }),
          item.prompt ? el("p", { class: "cloud-prompt", text: item.prompt, title: item.prompt }) : null, action));
    };
    function draw() {
      const cloud = Boolean(sources.value);
      const needle = search.value.trim().toLowerCase();
      const items = cloud ? remote : assetBrowser.items();
      const visible = needle ? items.filter((a) =>
        [a.name, a.kind, a.prompt, a.modelName, a.model, a.roomName, nameOfSource(a)].some((v) => v?.toLowerCase().includes(needle))) : items;
      results.classList.toggle("cloud-grid", cloud);
      fill(results, visible.map(cloud ? cloudCard : localRow));
      const loading = !cloud && assetBrowser.pending() && !items.length;
      status.textContent = note || (loading && "Loading assets…") || (!visible.length ? needle ? "No matching assets." : cloud ? "No finished assets yet." : "No assets in this project yet."
        : cloud ? `Save to ${project.name}` : `${visible.length} ${visible.length === 1 ? "asset" : "assets"} in ${project.name}`);
    }
    async function load(fresh = false) {
      const ticket = ++request;
      const source = sources.value;
      remote = [];
      note = "";
      refresh.hidden = !source;
      attach.hidden = Boolean(source);
      if (!source) return draw();
      note = "Loading assets…";
      refresh.disabled = true;
      draw();
      try {
        const query = new URLSearchParams({ source, limit: "30" });
        if (fresh) query.set("fresh", "1");
        const data = await api("/api/studio-library?" + query);
        if (!active() || ticket !== request) return;
        remote = data.ready ? data.items || [] : [];
        note = data.ready ? "" : data.note || "Connect this account in Studio to browse its library.";
      } catch (err) {
        if (ticket !== request || !active()) return;
        note = err.message;
      }
      refresh.disabled = false;
      draw();
    }
    sources.onchange = () => { search.value = ""; void load(); };
    search.oninput = draw;
    const refreshProjectAssets = () => {
      if (!active()) return;
      options();
      if (!sources.value) void load();
    };
    results.addEventListener("project-assets-changed", refreshProjectAssets);
    refreshProjectAssets();
  }

  function openAssets() {
    setPanel(state.panel === "studio-library" ? null : "studio-library");
    $("#panel .asset-browser input")?.focus();
  }

  // ---- Custom Project Icons & Project Notes (mounted inside Brief panel + sidebar project headers)
  function projectBadge(project) {
    if (!project) return null;
    if (project.icon) {
      return el("img", { class: "proj-badge is-img", src: `/api/projects/${encodeURIComponent(project.id)}/icon?v=${encodeURIComponent(project.icon)}`, alt: "" });
    }
    if (project.cover) {
      return el("img", { class: "proj-badge is-img is-cover", src: project.cover, alt: "", loading: "lazy" });
    }
    if (project.iconColor) {
      const letter = (project.name || "P").trim().charAt(0).toUpperCase() || "P";
      return el("span", { class: "proj-badge", style: `background:${project.iconColor}`, "data-letter": letter, "aria-hidden": "true" });
    }
    return null;
  }

  async function renderProjectExtras(project, host) {
    if (!project || !host) return;
    let notes = [];
    let editing = null; // null | { slug, title, text, isNew }

    const loadNotes = async () => {
      const res = await api(`/api/projects/${encodeURIComponent(project.id)}/notes`).catch(() => ({ notes: [] }));
      notes = res.notes || [];
      if (!editing) draw();
    };

    const draw = () => {
      const liveProj = state.projects.find((p) => p.id === project.id) || project;
      const letter = (liveProj.name || "P").trim().charAt(0).toUpperCase() || "P";
      const iconInput = el("input", {
        type: "file",
        accept: "image/png,image/jpeg,image/webp,image/gif",
        hidden: true,
        onchange: async (event) => {
          const picked = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!picked) return;
          try {
            const res = await fetch(`/api/projects/${encodeURIComponent(liveProj.id)}/icon`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: picked });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Could not upload icon.");
            upsertProject?.(data);
            draw();
          } catch (err) {
            flash(err.message);
          }
        },
      });

      const titleInput = editing
        ? el("input", { type: "text", class: "inline-input", id: "proj-note-title", placeholder: "Note title (e.g. Architecture decisions)", value: editing.title || "" })
        : null;
      const bodyArea = editing
        ? el("textarea", { class: "area", id: "proj-note-body", placeholder: "Markdown notes for this project…" })
        : null;
      if (bodyArea && editing) bodyArea.value = editing.text || "";

      const saveCurrentNote = async () => {
        if (!editing) return;
        const title = titleInput?.value.trim() || "";
        const text = bodyArea?.value || "";
        if (!title && !text.trim()) return flash("Write a title or some text first.");
        try {
          const res = await api(`/api/projects/${encodeURIComponent(liveProj.id)}/notes`, { slug: editing.isNew ? "" : editing.slug, title, text });
          notes = res.notes || [];
          editing = null;
          draw();
        } catch (err) {
          flash(err.message);
        }
      };

      fill(
        host,
        el(
          "div",
          { class: "field", id: "project-notes-field" },
          el(
            "div",
            { class: "note-list-head" },
            el("h3", { text: notes.length ? `Notes (${notes.length})` : "Notes" }),
            !editing
              ? el("button", {
                  type: "button",
                  class: "link-btn",
                  id: "proj-note-new",
                  text: "+ New note",
                  onclick: () => {
                    editing = { slug: "", title: "", text: "", isNew: true };
                    draw();
                    $("#proj-note-title")?.focus();
                  },
                })
              : null,
          ),
          el("p", { class: "help", text: "Notes are saved as Markdown. Agents in this project and Chief of Staff can find them when sharing is on in Shared memory." }),
          editing
            ? el(
                "div",
                { class: "note-editor" },
                titleInput,
                bodyArea,
                el(
                  "div",
                  { class: "row" },
                  el("button", { type: "button", class: "btn btn-you", id: "proj-note-save", text: "Save note", onclick: () => void saveCurrentNote() }),
                  el("button", {
                    type: "button",
                    class: "btn",
                    text: "Cancel",
                    onclick: () => {
                      editing = null;
                      draw();
                    },
                  }),
                ),
              )
            : null,
          notes.length
            ? el(
                "ul",
                { class: "ctx", id: "project-notes-list" },
                notes.map((n) =>
                  el(
                    "li",
                    { class: "ctx-row note-row", "data-note": n.slug },
                    el(
                      "button",
                      {
                        type: "button",
                        class: "note-row-main",
                        onclick: async () => {
                          const full = await api(`/api/projects/${encodeURIComponent(liveProj.id)}/notes/${encodeURIComponent(n.slug)}`).catch((err) => flash(err.message));
                          if (!full) return;
                          editing = { slug: full.slug, title: full.title, text: full.text, isNew: false };
                          draw();
                          $("#proj-note-body")?.focus();
                        },
                      },
                      el("b", { text: n.title }),
                      n.preview ? el("small", { text: n.preview }) : null,
                    ),
                    el(
                      "button",
                      {
                        type: "button",
                        class: "icon-btn",
                        "aria-label": `Delete ${n.title}`,
                        onclick: async (event) => {
                          event.stopPropagation();
                          const res = await api(`/api/projects/${encodeURIComponent(liveProj.id)}/notes/remove`, { slug: n.slug }).catch((err) => flash(err.message));
                          if (res?.notes) {
                            notes = res.notes;
                            if (editing?.slug === n.slug) editing = null;
                            draw();
                          }
                        },
                      },
                      icon("x", 12),
                    ),
                  ),
                ),
              )
            : !editing
              ? el("p", { class: "help", text: "No project notes yet." })
              : null,
        ),
        el(
          "div",
          { class: "field", id: "project-icon-field" },
          el("h3", { text: "Project icon" }),
          el(
            "div",
            { class: "proj-icon-row" },
            el(
              "div",
              {
                class: cls("proj-icon-preview", !liveProj.icon && liveProj.iconColor && "is-color"),
                style: !liveProj.icon && liveProj.iconColor ? `background:${liveProj.iconColor}` : false,
              },
              liveProj.icon
                ? el("img", { src: `/api/projects/${encodeURIComponent(liveProj.id)}/icon?v=${encodeURIComponent(liveProj.icon)}`, alt: "" })
                : letter,
            ),
            iconInput,
            el("button", { type: "button", class: "btn", onclick: () => iconInput.click() }, icon("clip", 13), "Upload icon"),
            el(
              "div",
              { class: "proj-colors", role: "group", "aria-label": "Project color badge" },
              PROJECT_COLORS.map((hex) =>
                el("button", {
                  type: "button",
                  class: "proj-color-dot",
                  style: `background:${hex}`,
                  "aria-label": `Set project color ${hex}`,
                  "aria-pressed": String(!liveProj.icon && liveProj.iconColor === hex),
                  onclick: async () => {
                    try {
                      if (liveProj.icon) await api(`/api/projects/${encodeURIComponent(liveProj.id)}/icon/clear`, {});
                      const updated = await api(`/api/projects/${encodeURIComponent(liveProj.id)}/icon`, { color: hex });
                      upsertProject?.(updated);
                      draw();
                    } catch (err) {
                      flash(err.message);
                    }
                  },
                }),
              ),
            ),
            liveProj.icon || liveProj.iconColor
              ? el("button", {
                  type: "button",
                  class: "link-btn",
                  text: "Reset",
                  onclick: async () => {
                    const updated = await api(`/api/projects/${encodeURIComponent(liveProj.id)}/icon/clear`, {}).catch((err) => flash(err.message));
                    if (updated) upsertProject?.(updated);
                    draw();
                  },
                })
              : null,
          ),
        ),
      );
    };

    draw();
    await loadNotes();
  }

  // ---- Self-Built Personal "Tools" panel
  function renderToolsDoor() {
    const btn = $("#tools-open");
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.panel === "tools"));
    const count = toolsList.length;
    renderDoorRow(btn, "execute", "Tools", count ? ` ${count} ${count === 1 ? "tool" : "tools"}` : "Build & run");
  }

  const {loadTools,onToolsEvent,renderToolsPanel}=createPersonalTools({
    $,el,api,icon,panelShell,state,flash,loadStudio,copyText,openToolUi,proposeTool,openConnections,
    projectForTools:()=>projectForTools?.() || projectOf?.(currentRoom()),
    notifyCount:tools=>{toolsList=tools;renderToolsDoor();},
  });

  // ---- Connect Your Phone (QR Bridge)
  function renderPhoneDoor() {
    const btn = $("#phone-open");
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.panel === "phone"));
    const n = (phoneState.devices || []).length;
    renderDoorRow(btn, "fetch", "Phone", phoneState.enabled ? (n ? `${n} ${n === 1 ? "device" : "devices"}` : "Ready to scan") : "Off", { dot: Boolean(phoneState.enabled) });
  }

  async function loadPhone() {
    const res = await api("/api/phone").catch(() => null);
    if (res) {
      takePhone(res);
      renderPhoneDoor();
      renderGuideDoor();
      if (state.panel === "phone") renderPhonePanel();
      if (state.panel === "guide") renderGuidePanel();
    }
  }

  /** How the link stands now. A code that was used, or is too old, is not shown any more. */
  function takePhone(data) {
    phoneState = data;
    if (data.pair) phoneCode = data.pair;
    else if (!data.enabled || !data.pairing) phoneCode = null;
  }

  function onPhoneEvent(data) {
    if (!data) return;
    takePhone(data);
    renderPhoneDoor();
    renderGuideDoor();
    if (state.panel === "phone") renderPhonePanel();
    if (state.panel === "guide") renderGuidePanel();
  }

  function renderPhonePanel() {
    const modeLabel = phoneState.mode === "tunnel" ? "Cloudflare Tunnel (anywhere)" : phoneState.mode === "tailscale" ? "Tailscale (anywhere)" : "Same Wi-Fi";
    const startWith = async (mode = "auto") => {
      phoneBusy = true;
      renderPhonePanel();
      try {
        takePhone(await api("/api/phone/start", { mode }));
        // You switched it on to pair a phone: the code is asked for right away.
        if (phoneState.enabled) takePhone(await api("/api/phone/pair", {}));
      } catch (err) {
        flash(err.message);
      } finally {
        phoneBusy = false;
        renderPhoneDoor();
        renderPhonePanel();
      }
    };
    const stopBridge = async () => {
      phoneBusy = true;
      renderPhonePanel();
      try {
        takePhone(await api("/api/phone/stop", {}));
      } catch (err) {
        flash(err.message);
      } finally {
        phoneBusy = false;
        renderPhoneDoor();
        renderPhonePanel();
      }
    };
    const refreshQr = async () => {
      try {
        takePhone(await api("/api/phone/pair", {}));
        renderPhonePanel();
      } catch (err) {
        flash(err.message);
      }
    };

    const qrSection = phoneState.enabled
      ? el(
          "div",
          { class: "field" },
          el("h3", { text: "Scan with iPhone camera" }),
          phoneCode?.svg && phoneCode.expiresAt > Date.now()
            ? el(
                "div",
                { class: "phone-qr-card", id: "phone-qr-card" },
                el("div", { class: "phone-qr-box", html: phoneCode.svg }),
                el("span", { class: "phone-meta", text: `${modeLabel} · works once, for five minutes` }),
                el("code", { class: "phone-url", text: phoneCode.url }),
                el(
                  "div",
                  { class: "row" },
                  el("button", { type: "button", class: "btn", id: "phone-new-qr", text: "New QR", onclick: () => void refreshQr() }),
                  el("button", { type: "button", class: "btn", text: "Copy link", onclick: (e) => copyText?.(phoneCode.url, e.currentTarget) }),
                ),
              )
            : el(
                "div",
                { class: "phone-qr-card" },
                el("span", { class: "phone-meta", text: "Show a code to pair a phone. It works once, for five minutes." }),
                el("button", { type: "button", class: "btn btn-you", id: "phone-new-qr", text: "Show a code", onclick: () => void refreshQr() }),
              ),
        )
      : null;

    const devices = phoneState.devices || [];

    panelShell(
      "Connect your phone",
      el(
        "div",
        { class: "field" },
        el("p", { class: "help", text: phoneState.pass === "wide" ? "Your phone can do nearly everything this page can. A paired phone stays paired for 30 days." : "Read your chats and answer your agents from your phone. Files, settings, posts and Studio jobs stay on this Mac. A paired phone stays paired for 30 days." }),
        phoneState.enabled && phoneState.mode === "lan" ? el("p", { class: "help", id: "phone-open-wifi", text: "On Wi-Fi this link is not encrypted. Use it at home, not on a network you share with strangers." }) : null,
        phoneState.problem ? el("p", { class: "help", id: "phone-problem", text: phoneState.problem }) : null,
        el(
          "div",
          { class: "swarm-lead-card" },
          el(
            "div",
            { class: "swarm-lead-text" },
            el("b", { text: phoneState.enabled ? "Phone Bridge is on" : "Phone Bridge is off" }),
            el("small", { text: phoneState.enabled ? `${modeLabel} · ${phoneState.url}` : `Ready on Wi-Fi (${phoneState.lanIp || "local"})` }),
          ),
          phoneState.enabled
            ? el("button", { type: "button", class: "act", id: "phone-toggle-btn", disabled: phoneBusy, text: phoneBusy ? "Stopping…" : "Turn off", onclick: () => void stopBridge() })
            : el("button", { type: "button", class: "btn btn-you", id: "phone-toggle-btn", disabled: phoneBusy, text: phoneBusy ? "Starting…" : "Turn on", onclick: () => void startWith("auto") }),
        ),
        phoneState.hasCloudflared && phoneState.enabled && phoneState.mode !== "tunnel"
          ? el("div", { class: "swarm-foot-row" }, el("button", { type: "button", class: "link-btn", disabled: phoneBusy, text: "Switch to Cloudflare Tunnel (cellular access)", onclick: () => void startWith("tunnel") }))
          : !phoneState.tailscale?.ip && !phoneState.hasCloudflared
            ? el("p", { class: "help", text: "Works on same Wi-Fi right now. For cellular access away from home, install Tailscale or `brew install cloudflared`." })
            : null,
      ),
      qrSection,
      el(
        "div",
        { class: "field" },
        el("h3", { text: devices.length ? `Paired devices (${devices.length})` : "Paired devices" }),
        devices.length
          ? el(
              "ul",
              { class: "ctx", id: "phone-devices-list" },
              devices.map((d) =>
                el(
                  "li",
                  { class: "ctx-row note-row" },
                  el("div", { class: "note-row-main" }, el("b", { text: d.label }), el("small", { text: `${d.ip || "local"} · paired ${new Date(d.createdAt).toLocaleDateString()}` })),
                  el("button", {
                    type: "button",
                    class: "act",
                    text: "Revoke",
                    onclick: async () => {
                      const res = await api("/api/phone/revoke", { id: d.id }).catch((err) => flash(err.message));
                      if (res) onPhoneEvent(res);
                    },
                  }),
                ),
              ),
            )
          : el("p", { class: "help", text: "No paired devices yet." }),
        devices.length > 1
          ? el(
              "div",
              { class: "swarm-foot-row" },
              el("button", {
                type: "button",
                class: "link-btn",
                text: "Revoke all devices",
                onclick: async () => {
                  const res = await api("/api/phone/revoke", { all: true }).catch((err) => flash(err.message));
                  if (res) onPhoneEvent(res);
                },
              }),
            )
          : null,
      ),
    );
  }

  // ---- Studio Agent Video Editor
  async function openVideoEditor(initialClipFile = "") {
    const project = studioProject() || projectOf?.(currentRoom());
    if (!project) return flash("Pick a project first.");
    setPanel("video-editor");
    vidState = {
      ...vidState,
      projectId: project.id,
      loading: true,
      result: null,
      error: "",
      ...(initialClipFile ? { clips: [{ file: initialClipFile, start: 0, end: 0 }] } : {}),
    };
    renderVideoPanel();
    try {
      const data = await api(`/api/projects/${encodeURIComponent(project.id)}/video/media`);
      vidState.videos = data.videos || [];
      vidState.sounds = data.sounds || [];
      vidState.loading = false;
      // Fill probed duration onto preselected or first clip
      if (initialClipFile) {
        const hit = vidState.videos.find((v) => v.file === initialClipFile);
        vidState.clips = [{ file: initialClipFile, start: 0, end: hit?.duration || 0, name: hit?.name || initialClipFile.split("/").pop(), maxDur: hit?.duration || 0 }];
      } else if (!vidState.clips.length && vidState.videos.length) {
        const first = vidState.videos[0];
        vidState.clips = [{ file: first.file, start: 0, end: first.duration || 0, name: first.name, maxDur: first.duration || 0 }];
      }
    } catch (err) {
      vidState.loading = false;
      vidState.error = err.message;
    }
    if (state.panel === "video-editor") renderVideoPanel();
  }

  function renderVideoPanel() {
    const project = state.projects.find((p) => p.id === vidState.projectId) || studioProject() || projectOf?.(currentRoom());
    const totalDur = vidState.clips.reduce((sum, c) => {
      const s = Math.max(0, Number(c.start) || 0);
      const e = Number(c.end) > s ? Number(c.end) : c.maxDur || 0;
      return sum + Math.max(0, e - s);
    }, 0);

    const addSelect = vidState.videos.length
      ? el(
          "select",
          { class: "swarm-select", id: "vid-add-select", "aria-label": "Choose clip to add" },
          vidState.videos.map((v) => el("option", { value: v.file, text: `${v.name}${v.duration ? ` (${v.duration.toFixed(1)}s)` : ""}` })),
        )
      : null;

    const doRender = async () => {
      if (!project || !vidState.clips.length) return;
      vidState.rendering = true;
      vidState.error = "";
      vidState.result = null;
      renderVideoPanel();
      try {
        const res = await api(`/api/projects/${encodeURIComponent(project.id)}/video/render`, {
          title: vidState.title || "timeline-edit",
          aspect: vidState.aspect,
          clips: vidState.clips.map((c) => ({ file: c.file, start: Number(c.start) || 0, ...(Number(c.end) > Number(c.start) ? { end: Number(c.end) } : {}) })),
          audio: vidState.audioFile ? { file: vidState.audioFile, volume: Number(vidState.audioVolume) || 0.85, start: 0 } : null,
          captions: vidState.captions.filter((c) => c.text?.trim()),
        });
        vidState.result = res;
        void loadStudio?.();
      } catch (err) {
        vidState.error = err.message;
      } finally {
        vidState.rendering = false;
        if (state.panel === "video-editor") renderVideoPanel();
      }
    };

    const askAgentVideo = () => {
      const summary = vidState.clips.map((c, i) => `${i + 1}. ${c.file} (${c.start || 0}s..${c.end || c.maxDur || "end"}s)`).join("\n");
      const audioLine = vidState.audioFile ? `\nAudio track: ${vidState.audioFile}` : "";
      dispatchPrompt?.(
        `Edit these video clips for me using the "studio_video_edit" tool (target aspect: ${vidState.aspect}):\n${summary || "(pick from studio_library)"}${audioLine}\n\nTrim dead air, add punchy timed hook captions, and export a clean cut into studio/.`,
      );
    };

    panelShell(
      "Video Editor",
      el(
        "div",
        { class: "field" },
        el("h3", { text: `Timeline${totalDur ? ` · ${totalDur.toFixed(1)}s` : ""}` }),
        el("p", { class: "help", text: "Trim, reorder, mix audio, and burn captions locally with ffmpeg. Exports straight onto your Studio wall." }),
        vidState.loading ? el("p", { class: "help", text: "Scanning project media…" }) : null,
        !vidState.loading && !vidState.videos.length ? el("p", { class: "help", text: "No video clips in this project yet. Generate one in Studio or drop an .mp4 into the project folder." }) : null,
        vidState.clips.length
          ? el(
              "div",
              { class: "tool-list", id: "vid-timeline" },
              vidState.clips.map((clip, idx) =>
                el(
                  "div",
                  { class: "vid-clip", "data-clip-idx": String(idx) },
                  el(
                    "div",
                    { class: "vid-clip-head" },
                    el("b", { text: `${idx + 1}. ${clip.name || clip.file.split("/").pop()}` }),
                    el(
                      "div",
                      { class: "mem-actions" },
                      idx > 0
                        ? el("button", {
                            type: "button",
                            class: "icon-btn",
                            "aria-label": "Move clip up",
                            onclick: () => {
                              [vidState.clips[idx - 1], vidState.clips[idx]] = [vidState.clips[idx], vidState.clips[idx - 1]];
                              renderVideoPanel();
                            },
                          }, icon("up", 11))
                        : null,
                      el("button", {
                        type: "button",
                        class: "icon-btn",
                        "aria-label": "Remove clip",
                        onclick: () => {
                          vidState.clips.splice(idx, 1);
                          renderVideoPanel();
                        },
                      }, icon("x", 11)),
                    ),
                  ),
                  el(
                    "div",
                    { class: "vid-clip-times" },
                    el(
                      "label",
                      {},
                      "Start (s)",
                      el("input", {
                        type: "number",
                        step: "0.1",
                        min: "0",
                        value: String(clip.start ?? 0),
                        oninput: (e) => {
                          clip.start = Number(e.currentTarget.value) || 0;
                        },
                      }),
                    ),
                    el(
                      "label",
                      {},
                      "End (s)",
                      el("input", {
                        type: "number",
                        step: "0.1",
                        min: "0",
                        value: String(clip.end || clip.maxDur || ""),
                        placeholder: clip.maxDur ? String(clip.maxDur) : "full",
                        oninput: (e) => {
                          clip.end = Number(e.currentTarget.value) || 0;
                        },
                      }),
                    ),
                  ),
                ),
              ),
            )
          : null,
        addSelect
          ? el(
              "div",
              { class: "swarm-note-add" },
              addSelect,
              el("button", {
                type: "button",
                class: "btn",
                id: "vid-add-btn",
                text: "+ Clip",
                onclick: () => {
                  const chosen = vidState.videos.find((v) => v.file === addSelect.value);
                  if (!chosen) return;
                  vidState.clips.push({ file: chosen.file, start: 0, end: chosen.duration || 0, name: chosen.name, maxDur: chosen.duration || 0 });
                  renderVideoPanel();
                },
              }),
            )
          : null,
      ),
      el(
        "div",
        { class: "field" },
        el("h3", { text: "Frame & Audio" }),
        el(
          "div",
          { class: "vid-aspects", role: "group", "aria-label": "Aspect ratio" },
          ["original", "9:16", "1:1", "16:9"].map((ratio) =>
            el("button", {
              type: "button",
              class: "vid-aspect",
              "aria-pressed": String(vidState.aspect === ratio),
              text: ratio === "original" ? "Orig" : ratio,
              onclick: () => {
                vidState.aspect = ratio;
                renderVideoPanel();
              },
            }),
          ),
        ),
        vidState.sounds.length
          ? el(
              "div",
              { class: "tool-field", style: "margin-top:0.5rem" },
              el("label", { text: "Voiceover / Music track" }),
              el(
                "select",
                {
                  class: "swarm-select",
                  onchange: (e) => {
                    vidState.audioFile = e.currentTarget.value;
                    renderVideoPanel();
                  },
                },
                el("option", { value: "", selected: !vidState.audioFile, text: "None (keep clip audio)" }),
                vidState.sounds.map((s) => el("option", { value: s.file, selected: vidState.audioFile === s.file, text: `${s.name}${s.duration ? ` (${s.duration.toFixed(1)}s)` : ""}` })),
              ),
            )
          : null,
      ),
      el(
        "div",
        { class: "field" },
        el(
          "div",
          { class: "note-list-head" },
          el("h3", { text: "Burn-in captions" }),
          el("button", {
            type: "button",
            class: "link-btn",
            id: "vid-cap-add",
            text: "+ Add caption",
            onclick: () => {
              const lastEnd = vidState.captions.at(-1)?.end || 0;
              vidState.captions.push({ start: lastEnd, end: lastEnd + 2.5, text: "" });
              renderVideoPanel();
            },
          }),
        ),
        vidState.captions.length
          ? el(
              "div",
              { class: "tool-list" },
              vidState.captions.map((cap, idx) =>
                el(
                  "div",
                  { class: "vid-cap-row" },
                  el("input", { type: "number", step: "0.5", value: String(cap.start), title: "Start seconds", oninput: (e) => (cap.start = Number(e.currentTarget.value) || 0) }),
                  el("input", { type: "number", step: "0.5", value: String(cap.end), title: "End seconds", oninput: (e) => (cap.end = Number(e.currentTarget.value) || 0) }),
                  el("input", { type: "text", placeholder: "Caption text…", value: cap.text, oninput: (e) => (cap.text = e.currentTarget.value) }),
                  el("button", {
                    type: "button",
                    class: "icon-btn",
                    "aria-label": "Remove caption",
                    onclick: () => {
                      vidState.captions.splice(idx, 1);
                      renderVideoPanel();
                    },
                  }, icon("x", 11)),
                ),
              ),
            )
          : el("p", { class: "help", text: "Optional timed captions burned straight onto the exported video." }),
      ),
      el(
        "div",
        { class: "field" },
        el(
          "div",
          { class: "row" },
          el("button", { type: "button", class: "btn btn-you", id: "vid-render-btn", disabled: vidState.rendering || !vidState.clips.length, onclick: () => void doRender() }, icon("play", 12), vidState.rendering ? "Rendering…" : "Export to Studio"),
          el("button", { type: "button", class: "btn", onclick: askAgentVideo }, "Ask agent"),
        ),
        vidState.error ? el("p", { class: "help", role: "alert", text: vidState.error }) : null,
        vidState.result
          ? el(
              "div",
              { class: "tool-out", id: "vid-export-result" },
              el("pre", { text: `Exported ${vidState.result.file} (${vidState.result.width}×${vidState.result.height}, ${vidState.result.duration}s) in ${(vidState.result.ms / 1000).toFixed(1)}s.` }),
              el(
                "div",
                { class: "row" },
                el("button", {
                  type: "button",
                  class: "btn",
                  text: "Send to Socials draft",
                  onclick: async (e) => {
                    const btn = e.currentTarget;
                    btn.disabled = true;
                    try {
                      await api("/api/socials-posts", { text: "", to: [], media: [{ project: project.id, file: vidState.result.file }] });
                      btn.textContent = "Saved to Socials";
                    } catch (err) {
                      btn.disabled = false;
                      flash(err.message);
                    }
                  },
                }),
              ),
            )
          : null,
      ),
    );
  }

  // ---- Next-Action Pills beneath the latest finished agent reply
  function nextActionsNode(m, isLatest) {
    if (!isLatest || m.delegation || !m.text || m.text.length < 32) return null;
    const room = currentRoom();
    const project = projectOf?.(room);
    const firstHeading = (m.text.split("\n").find((l) => l.trim()) || "Note").replace(/^#+\s*/, "").slice(0, 60);

    return el(
      "div",
      { class: "next-actions", role: "group", "aria-label": "Next actions" },
      project
        ? el("button", {
            type: "button",
            class: "next-pill",
            title: "Save this answer as a searchable Markdown Project Note",
            onclick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try {
                await api(`/api/projects/${encodeURIComponent(project.id)}/notes`, { title: firstHeading, text: m.text });
                btn.textContent = "Saved to Notes";
              } catch (err) {
                btn.disabled = false;
                flash(err.message);
              }
            },
          }, icon("doc", 11), "Save as Note")
        : null,
      el("button", {
        type: "button",
        class: "next-pill",
        title: "Drop this answer into Socials drafts (never auto-posts)",
        onclick: async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            if(m.text.length>4800) throw new Error("This answer exceeds 4,800 characters. Shorten it before saving a draft.");
            await api("/api/socials-posts", {project:projectOf(currentRoom())?.id, text:m.text, to: [], media: [] });
            btn.textContent = "Drafted in Socials";
          } catch (err) {
            btn.disabled = false;
            flash(err.message);
          }
        },
      }, icon("pass", 11), "Draft for Socials"),
      el("button", {
        type: "button",
        class: "next-pill",
        title: "Turn this workflow or output into a 1-click personal tool",
        onclick: () => {
          void proposeTool("Propose the method in this answer as a reusable tool using tools_create. Wait for review before running.\n\n"+m.text,projectOf(currentRoom()));
        },
      }, icon("plus", 11), "Turn into Tool"),
    );
  }

  // ---- Visual Project Icon Dock + Dismissible "Get Started" Checklist
  function renderProjectDock() {
    const dock = $("#proj-dock");
    if (!dock) return;
    const room = currentRoom();
    const isChief = Boolean(room?.chief && prefs.tab !== "studio" && prefs.tab !== "socials");
    const activeProjId = !isChief && prefs.tab !== "studio" && prefs.tab !== "socials" ? room?.project : "";

    const openProject = async (project) => {
      if (prefs.tab === "studio" || prefs.tab === "socials") setTab?.("chats");
      const latest = state.rooms
        .filter((r) => r.project === project.id && !r.chief && !r.archived)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
      if (latest) await openRoom?.(latest.id);
      else await newChat?.(project.id);
    };

    fill(
      dock,
      el(
        "button",
        {
          type: "button",
          id: "dock-chief",
          class: cls("dock-tile is-chief", isChief && "is-active"),
          title: "Chief of Staff — cross-project chat across all briefs, notes, Studio & Socials",
          "aria-label": "Chief of Staff",
          onclick: () => void openChief?.(),
        },
        icon("spark", 14),
      ),
      state.projects.map((project) => {
        const letter = (project.name || "P").trim().charAt(0).toUpperCase() || "P";
        const active = project.id === activeProjId;
        const thumbSrc = project.icon ? `/api/projects/${encodeURIComponent(project.id)}/icon?v=${encodeURIComponent(project.icon)}` : project.cover || "";
        return el(
          "button",
          {
            type: "button",
            class: cls("dock-tile", !thumbSrc && project.iconColor && "is-color", thumbSrc && "is-thumb", active && "is-active"),
            style: !thumbSrc && project.iconColor ? `background:${project.iconColor}` : false,
            "data-dock-project": project.id,
            title: `${project.name}${project.madeCount ? ` · ${project.madeCount} made` : project.notesCount ? ` (${project.notesCount} notes)` : ""}`,
            "aria-label": `Switch to ${project.name}`,
            onclick: () => void openProject(project),
          },
          thumbSrc ? el("img", { src: thumbSrc, alt: "", loading: "lazy" }) : letter,
        );
      }),
      el(
        "button",
        {
          type: "button",
          class: "dock-tile",
          id: "dock-add",
          title: "New project",
          "aria-label": "New project",
          onclick: () => createProjectInline?.(),
        },
        icon("plus", 13),
      ),
    );
  }

  function guideItems() {
    const readyCount = [...state.agents.values()].filter(usable).length;
    const room = currentRoom();
    return [
      { id: "agents", title: "Connect your agents", desc: "2+ subscriptions ready side by side", done: readyCount >= 2, run: () => setPanel("agents") },
      { id: "sky", title: "Try Dynamic Sky", desc: "Horizons that follow your Mac's clock", done: prefs.wallpaper === "sky", run: () => setPanel("look") },
      { id: "icon", title: "Set a project icon", desc: "Upload an icon or color tile in Brief", done: state.projects.some((p) => p.icon || p.iconColor), run: () => setPanel("brief") },
      { id: "note", title: "Write a Project Note", desc: "Auto-searchable by every agent in Memory", done: state.projects.some((p) => (p.notesCount || 0) > 0), run: () => setPanel("brief") },
      { id: "swarm", title: "Configure a Swarm", desc: "Pick a Lead, multi-dot workers & models", done: Boolean(room?.lead || (state.combos || []).some((c) => !c.builtin)), run: () => openCrew?.() },
      { id: "tool", part: "tools", title: "Build a personal Tool", desc: "Reusable 1-click scripts or micro-apps", done: toolsList.some((t) => !t.builtin), run: () => setPanel("tools") },
      { id: "phone", part: "phone", title: "Connect your phone", desc: "Scan QR to drive Swarms from iPhone", done: (phoneState.devices || []).length > 0, run: () => setPanel("phone") },
    ].filter((item) => !item.part || partOn(item.part)); // a step about a part that is off is not a step yet
  }

  function renderGuideDoor() {
    const btn = $("#guide-open");
    if (!btn) return;
    const items = guideItems();
    const doneCount = items.filter((i) => i.done).length;
    const hide = Boolean(prefs.guideDismissed) || doneCount === items.length;
    btn.hidden = hide;
    if (hide) return;
    btn.setAttribute("aria-pressed", String(state.panel === "guide"));
    renderDoorRow(btn, "todo", "Get started", `${doneCount} / ${items.length}`);
  }

  function renderGuidePanel() {
    const items = guideItems();
    const doneCount = items.filter((i) => i.done).length;
    const pct = Math.round((doneCount / items.length) * 100);
    panelShell(
      "Get started",
      el(
        "div",
        { class: "field" },
        el("h3", { text: `${doneCount} of ${items.length} ready` }),
        el("p", { class: "help", text: "Quick tour of abracadabra's creature comforts. Dismiss anytime." }),
        el("div", { class: "guide-bar" }, el("i", { style: `transform:scaleX(${(pct / 100).toFixed(3)})` })),
      ),
      el(
        "div",
        { class: "field" },
        el(
          "ul",
          { class: "ctx", id: "guide-list" },
          items.map((item) =>
            el(
              "li",
              { class: cls("ctx-row guide-item", item.done && "is-done"), "data-guide": item.id },
              el("span", { class: cls("guide-check", item.done && "is-done"), "aria-hidden": "true" }, item.done ? icon("check", 11) : null),
              el("div", { class: "note-row-main" }, el("b", { text: item.title }), el("small", { text: item.desc })),
              !item.done ? el("button", { type: "button", class: "btn", text: "Do it", onclick: item.run }) : null,
            ),
          ),
        ),
        el(
          "div",
          { class: "swarm-foot-row" },
          el("button", {
            type: "button",
            class: "link-btn",
            id: "guide-dismiss",
            text: "Dismiss checklist",
            onclick: () => {
              prefs.guideDismissed = true;
              savePrefs();
              renderGuideDoor();
              setPanel(null);
            },
          }),
        ),
      ),
    );
  }

  applyWallpaper();
  renderSwarmDoor();
  renderToolsDoor();
  renderPhoneDoor();
  renderGuideDoor();
  setInterval(() => {
    if (prefs.wallpaper === "sky") applyWallpaper();
  }, 600_000);

  return {
    applyWallpaper,
    renderLookDoor,
    renderSwarmDoor,
    renderLookPanel,
    wallpaperTiles,
    photoButton,
    loadRoomHive,
    onHiveEvent,
    renderHiveBar,
    renderSwarmPanel,
    mountMemoryControls,
    renderAssetsPanel,
    refreshProjectAssets: () => $("#panel .asset-results")?.dispatchEvent(new Event("project-assets-changed")),
    openAssets,
    projectBadge,
    renderProjectExtras,
    loadTools,
    onToolsEvent,
    renderToolsDoor,
    renderToolsPanel,
    loadPhone,
    onPhoneEvent,
    renderPhoneDoor,
    renderPhonePanel,
    openVideoEditor,
    renderVideoPanel,
    nextActionsNode,
    boardOf: (roomId) => boards.get(roomId),
    renderProjectDock,
    renderGuideDoor,
    renderGuidePanel,
  };
}
