import { createVoice } from "./voice.js";

// A catalog card can suggest a running app. Only an explicit click can bind it.
// Duplicate display names always require a manual choice.
function suggestion(apps, tool) {
  if (!tool) return;
  const name = text => text.toLowerCase().replace(/^adobe /, "")
    .replace(/ (?:cc )?\d+(?:\.\d+){0,2}$/, "").replace(/^davinci resolve studio$/, "davinci resolve");
  const matches = apps.filter(app => tool.bundleId
    ? app.id === tool.bundleId
    : tool.name && name(app.name) === name(tool.name));
  if (matches.length === 1) return matches[0];
}

// The server binds a running instance to one project. Never retain an action
// list across a refresh, a process restart, or a change of project.
export function openAppControl({ el, icon, api, project, detail, modal, onUpdate, onRead, preferredApp }) {
  const root = el("div", { class: "ct-control" });
  const content = el("div", { class: "ct-control-content" });
  const status = el("p", { class: "ct-note", role: "status", "aria-live": "polite" });
  root.append(content, status);
  detail(icon("monitor", 20), "App control", (project?.name || "Project") + " · This Mac", root);
  if (!project?.id) {
    status.textContent = "Choose a project before assigning a Mac app.";
    return;
  }

  const path = "/api/app-control/" + encodeURIComponent(project.id);
  const active = () => modal.open && root.isConnected !== false;
  const note = text => el("p", { class: "ct-note", text });
  const footer = (...children) => el("div", { class: "ct-actions" }, children);
  const button = (text, onclick, primary = false) =>
    el("button", { class: primary ? "ct-btn ct-primary" : "ct-btn", type: "button", "aria-label": text, text, onclick });
  const refresh = () => button("Refresh", () => sync());
  let voice, browsing = false;
  let busy = false, readAgain = false, replacing = false, choice, lastSession;

  // Returning from System Settings or a newly launched app refreshes the list.
  // A focus event during a request queues one read, never a second command.
  const win = root.ownerDocument?.defaultView;
  function onFocus() {
    if (!active()) return stopWatching();
    if (browsing) return;
    if (busy) readAgain = true;
    else void sync();
  }
  function stopWatching() {
    voice?.destroy();
    win?.removeEventListener("focus", onFocus);
  }
  win?.addEventListener("focus", onFocus);
  modal.addEventListener("close", stopWatching, { once: true });

  function resetChoice() {
    replacing = false;
    preferredApp = undefined;
    choice = undefined;
  }

  function permissions({ authorized, selected: id, session }) {
    if (authorized) return el("span", { class: "ct-ready", text: "Accessibility allowed" });
    return el("div", { class: "ct-spec" },
      el("div", { class: "ct-permission" }, el("strong", { text: "App commands" }), note("Optional")),
      note("To find commands and control windows, allow the app-control helper under Privacy & Security → Accessibility. macOS grants this permission across apps."),
      button("Open Accessibility settings", () => sync({ action: "permissions", id, session })));
  }

  function choose(list, suggested) {
    const { apps, selected, session, problem } = list;
    const back = selected && button("Cancel", () => { resetChoice(); return sync(); });
    if (problem && !apps.length) return [el("p", { class: "ct-warning", text: problem }), footer(back, refresh())];
    if (!apps.length) return [
      note("Open " + (preferredApp?.name || "an app") + " on this Mac, then return here to assign it."),
      footer(back, refresh()),
    ];
    const picker = el("select", { class: "ct-select", "aria-label": "Choose an app" },
      el("option", { value: "", text: "Choose an app…" }),
      apps.map(({ id, name }) => el("option", { value: id, text: name })));
    const identity = el("span", { class: "ct-control-id", hidden: true });
    const assign = button(selected ? "Replace app" : "Assign app", () => {
      const target = apps.find(app => app.id === picker.value);
      if (target) return sync({ action: "assign", id: target.id, session });
    }, true);
    function updateChoice() {
      const target = apps.find(app => app.id === picker.value);
      identity.hidden = !target;
      identity.textContent = target?.id || "";
      assign.disabled = !target || (target.id === selected && !problem);
    }
    const desired = choice ?? suggested?.id;
    picker.value = apps.some(app => app.id === desired) ? desired : "";
    picker.addEventListener("change", () => { choice = picker.value; updateChoice(); });
    updateChoice();
    const previous = apps.find(app => app.id === selected)?.name || selected;
    return [
      selected && note("This will replace " + previous + " for " + project.name + "."),
      preferredApp && !suggested && !choice && note("Open " + preferredApp.name + " and return here, or choose a running app below."),
      el("label", { class: "ct-field" }, "Running apps", picker, identity),
      note("Bring one app to the front without extra permissions. Each click runs one command. Reassign the app if it restarts."),
      permissions(list),
      footer(back, refresh(), assign),
    ].filter(Boolean);
  }

  function assigned({ apps, selected: id, session, authorized, actions, problem }) {
    const app = apps.find(item => item.id === id);
    const available = actions.filter(item => item.id === "focus" || authorized === true);
    const ready = app && !problem && available.length > 0;
    const disconnect = button("Disconnect", () => sync({ action: "disconnect", id, session }));
    const change = button("Change app", () => { replacing = true; return sync(); });
    const target = el("div", { class: "ct-control-target" },
      el("div", {},
        el("strong", { text: app?.name || "App unavailable" }),
        el("div", { class: "ct-control-id", text: id })),
      ready && el("span", { class: "ct-ready", text: "Assigned" }));
    const body = [target];
    if (!ready) {
      body.push(el("p", { class: "ct-warning", text: problem ||
        (app ? "No actions available. Refresh to check again." : "Reopen this app, then refresh to assign it again.") }));
      if (app && problem) body.push(button("Reassign app", () => sync({ action: "assign", id, session }), true));
    } else {
      const commands = available.map(({ id: command, label }) =>
        button(label, () => sync({ action: "perform", id, session, command }, label)));
      if (authorized) body.push(button("Find commands", () => browse(app, session), true));
      body.push(note("Window controls"),
        el("div", { class: "ct-control-commands", role: "group", "aria-label": "App commands" }, commands));
      body.push(permissions({ authorized, selected: id, session }));
      if (authorized && available.every(a => a.id === "focus"))
        body.push(note("This app has no supported window controls right now. Open a window, then refresh."));
    }
    body.push(footer(disconnect, apps.some(a => a.id !== id) && change, refresh()));
    return body;
  }

  async function browse(app, session, query = "") {
    if (!active() || busy) return;
    browsing = busy = true;
    voice?.destroy();
    content.replaceChildren();
    status.className = "ct-note";
    status.textContent = "Reading commands from " + app.name + "…";
    const back = () => button("Back", () => sync());
    const scope = { id: app.id, session };
    let list;
    try {
      list = await api(path, { action: "inspect", ...scope });
      if (!Array.isArray(list?.commands)) throw new Error("Couldn’t read this app’s commands.");
    } catch (error) {
      if (!active()) return;
      status.className = "ct-error";
      status.textContent = error.message || "Couldn’t read this app’s commands.";
      content.replaceChildren(footer(back(), button("Try again", () => browse(app, session, query))));
      return;
    } finally { busy = false; }
    if (!active()) return;
    status.textContent = "";
    const label = { menu: "Menu", button: "Button", shortcut: "Shortcut" };
    const title = el("strong", { text: app.name });
    const rescan = button("Rescan", () => browse(app, session, query));
    const until = Date.now() + list.expiresInMs;
    function review(row) {
      if (!active() || busy) return;
      voice?.destroy();
      const cancel = button("Back", show);
      const run = button("Run once", () => sync({ action: "invoke", ...scope, handle: row.handle },
        row.label + " to " + app.name), true);
      const expired = Date.now() >= until;
      content.replaceChildren(title,
        el("div", { class: "ct-spec ct-command-review" },
          note(label[row.kind]), el("strong", { text: row.label })),
        note(expired ? "This list expired. Rescan to check what’s available." :
          row.kind === "shortcut" ? "This sends the default shortcut to the focused editor. It can edit your document. Custom keymaps can change what it does." :
          "This will press the selected control once in the assigned app."),
        footer(cancel, expired ? rescan : run));
      cancel.focus();
    }
    function show() {
      if (!active() || busy) return;
      const actions = footer(back(), rescan);
      if (!list.commands.length) {
        content.replaceChildren(title, note("No supported commands found. Open a document, close any dialogs and rescan. Some apps don’t expose their controls to macOS."), actions);
        return;
      }
      const input = el("input", { type: "search", placeholder: "Find a command", "aria-label": "Find a command", autocomplete: "off", spellcheck: "false" });
      input.value = query;
      const mic = el("button", { type: "button", class: "ct-command-mic" });
      const hint = el("div", { hidden: true });
      const results = el("div", { class: "ct-command-list", role: "group", "aria-label": "Matching commands" });
      function filter() {
        query = input.value;
        const words = query.toLowerCase().trim().split(/\s+/);
        const matches = list.commands.filter(row => words.every(w => row.label.toLowerCase().includes(w)));
        results.replaceChildren(...matches.map(row => el("button", {
          class: "ct-command-row", type: "button", onclick: () => review(row)
        }, el("span", { text: row.label }), el("small", { text: label[row.kind] }), icon("right", 13))));
        if (!matches.length) results.append(note("No matches. Try a shorter name or rescan the app."));
        results.scrollTop = 0;
      }
      input.addEventListener("input", filter);
      input.addEventListener("keydown", event => {
        if ((event.key === "ArrowDown" || event.key === "Enter") && !event.isComposing) {
          event.preventDefault();
          results.querySelector("button")?.focus();
        }
      });
      content.replaceChildren(title, el("div", { class: "ct-find" }, icon("search", 16), input, mic),
        hint, results, note(list.truncated ? "Showing a partial list. Select a command to review it." :
          "Select a command to review it. Results expire in two minutes."), actions);
      voice = createVoice({ input, button: mic, icon, status: hint, scope: () => active() && input.isConnected ? session : null });
      filter();
      input.focus();
    }
    show();
  }

  async function sync(request, label) {
    if (busy || !active()) return;
    browsing = false;
    voice?.destroy();
    busy = true;
    content.setAttribute("aria-busy", "true");
    for (const control of content.querySelectorAll("button,select")) control.disabled = true;
    const progress = { assign: "Assigning app…", disconnect: "Disconnecting…", perform: "Running command…", invoke: "Sending command…", permissions: "Opening settings…" };
    status.className = "ct-note";
    status.textContent = progress[request?.action] || "Checking running apps…";
    let error = "", message = "";
    if (request) {
      try {
        await api(path, request);
        if (request.action === "assign" || request.action === "disconnect") resetChoice();
        if (request.action === "perform") message = label + " completed.";
        if (request.action === "invoke") message = "Sent " + label + ".";
      } catch (err) {
        error = err.message || "Couldn’t update app control.";
      }
    }

    // A failed command can mean the app has quit. Re-read even then. A
    // refresh retries only the read and never repeats the previous command.
    try {
      const list = await api(path);
      if (!active()) return;
      if (!Array.isArray(list?.apps) || !Array.isArray(list.actions) || typeof list.selected !== "string") {
        throw new Error("Couldn’t read the app list. Refresh to try again.");
      }
      onRead?.(list.selected);
      if (lastSession !== undefined && lastSession !== list.session) resetChoice();
      lastSession = list.session;
      const suggested = suggestion(list.apps, preferredApp);
      if (preferredApp && list.selected) {
        if (suggested?.id === list.selected) resetChoice();
        else replacing = true;
      }
      content.replaceChildren(...(list.selected && !replacing ? assigned(list) : choose(list, suggested)));
    } catch (err) {
      if (!active()) return;
      error = [error || message, err.message || "Couldn’t refresh app control."].filter(Boolean).join(" ");
      content.replaceChildren(footer(refresh()));
    } finally {
      busy = false;
      content.setAttribute("aria-busy", "false");
      status.className = error ? "ct-error" : "ct-note";
      status.textContent = error || message;
    }
    if (request?.action === "assign" || request?.action === "disconnect") onUpdate?.();
    if (readAgain && active()) {
      readAgain = false;
      return sync();
    }
  }

  return sync();
}
