// The parts of the app you can switch on and off, on the page (the record is the server's: server/parts.mjs).
//
// Anything in the page that belongs to one part carries data-needs-part="ID". While that part is off it does
// not show: one small style sheet, rebuilt on every switch, hides it. So a tab, a Settings row or a button
// joins a part with one attribute, and nothing has to be drawn again to hide it.
//
// A server from before parts existed says nothing about them: then every part counts as on.

/**
 * `state`: the page's state (it gets `parts` and `welcomed`). `api`: the page's way to ask the server.
 * `onSwitch(id, on)`: told after a part was switched, here or in another open page.
 * `guide(id, name)`: opens the part's set-up guide (web/ui/part-guides.js).
 */
export function createParts({ el, api, state, flash = () => {}, onSwitch = () => {}, guide = null }) {
  const sheet = document.createElement("style");
  sheet.id = "parts-off";
  document.head.append(sheet);

  const known = () => (Array.isArray(state.parts) ? state.parts : []);
  /** Is this part on? One the server never named is on. */
  const on = (id) => known().find((part) => part.id === id)?.on !== false;

  /** Hide what belongs to parts that are off. */
  function apply() {
    const off = known().filter((part) => !part.on).map((part) => part.id);
    sheet.textContent = off.map((id) => `[data-needs-part~="${id}"]{display:none !important}`).join("\n");
  }

  /** Take what the server says: at load, and whenever a part is switched anywhere. */
  function take(view) {
    if (!view || !Array.isArray(view.parts)) return;
    const before = new Map(known().map((part) => [part.id, part.on]));
    state.parts = view.parts;
    state.welcomed = view.welcomed !== false;
    state.partsLost = view.partsLost === true;
    apply();
    for (const part of view.parts) if (before.has(part.id) && before.get(part.id) !== part.on) onSwitch(part.id, part.on);
  }

  async function set(id, value) {
    try {
      take(await api("/api/parts", { id, on: value }));
    } catch (err) {
      flash(err.message);
    }
  }

  /** One part as a row: its name, what it is, what it needs, and its switch. */
  function row(part, tells) {
    const flip = el("button", { type: "button", class: "switch", role: "switch", "aria-checked": String(part.on), "aria-label": part.name }, el("i"));
    flip.onclick = async () => {
      const next = flip.getAttribute("aria-checked") !== "true";
      flip.setAttribute("aria-checked", String(next)); // at once; the server's word follows
      await set(part.id, next);
      if (next && tells && on(part.id)) guide?.(part.id, part.name);
    };
    return el(
      "div",
      { class: "welcome-part", "data-part": part.id },
      el("div", { class: "welcome-part-text" }, el("b", { text: part.name }), el("span", { text: part.about }), el("button", { type: "button", class: "link-btn part-how", "aria-label": `Needs ${part.needs}. How to set up ${part.name}`, text: `Needs ${part.needs}`, onclick: () => guide?.(part.id, part.name) })),
      flip,
    );
  }

  /**
   * Every part as a list of rows. `id`: the list's own id, so the welcome's list and Settings' stay apart.
   * `tells`: switching a part on opens its guide at once. Not on the welcome, where you pick several.
   */
  const list = (id, { tells = false } = {}) =>
    el(
      "div",
      { class: "welcome-parts", id },
      state.partsLost ? el("p", { class: "parts-lost", role: "status", text: "Which parts you had switched on could not be read, so all of them are off. Switch on the ones you use." }) : null,
      ...known().map((part) => row(part, tells)),
    );

  return { on, apply, take, set, list, known };
}
