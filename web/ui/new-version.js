// "A new version is out" (server/new-version.mjs): a small notice under the top bar, a sheet that says what to do,
// and what Settings, General shows about it. The app never replaces itself: you get the new one when it suits you.

/** What to do, step by step. `app`: this is the downloaded app, and there is a file that fits this Mac. */
export const stepsFor = (app) =>
  app
    ? [
        ["Download it", "Your browser puts it in your Downloads."],
        ["Quit abracadabra", "Let an agent that is still working finish first."],
        ["Drag the new one in", "Open the file, drag the app to Applications and pick Replace."],
      ]
    : [
        ["Get the new code", "In the app's folder, run git pull and then npm install."],
        ["Start it again", "The way you always do. If you installed the Mac window, run zsh scripts/install-mac.sh again."],
      ];

/** `el`: the page's own builder. `api`: asks the server. `pill`: the notice's button. `changed`: Settings may be open. */
export function createNewVersion({ el, api, pill, changed = () => {} }) {
  let known = { can: false, on: true, have: "", next: null };
  let sheet = null;

  function heard(view) {
    known = view;
    const { next } = known;
    pill.hidden = !next || next.later;
    if (next) pill.querySelector("span").textContent = `Version ${next.version} is out`;
    changed();
  }
  const send = (body) => api("/api/new-version", body).then(heard);

  function close() {
    sheet?.close();
    sheet?.remove();
    sheet = null;
  }

  function open() {
    const { next, have } = known;
    if (!next) return;
    close();
    let taken = false; // after the download starts the notice stays, as a reminder, until the new one is in
    const away = el("button", { type: "button", class: "btn guide-close", text: "Later", onclick: () => (close(), taken || void send({ later: next.version }).catch(() => {})) });
    const mine = el(
      "dialog",
      { id: "new-version-sheet", class: "part-guide glass-pop", "aria-labelledby": "new-version-title" },
      el("h2", { id: "new-version-title", text: `Version ${next.version} is out` }),
      el("p", { class: "guide-lead", text: `You have ${have}. Your chats and settings stay as they are.` }),
      el("ul", { class: "guide-steps" }, stepsFor(next.app).map(([title, text]) => el("li", {}, el("div", { class: "guide-head" }, el("b", { text: title })), el("p", { text })))),
      next.app ? el("p", { class: "guide-note" }, el("a", { class: "link-btn", href: next.page, target: "_blank", rel: "noopener", text: "What's new in it" })) : null,
      el(
        "div",
        { class: "confirm-keys" },
        away,
        // The sheet stays open after the press: the other steps are still to do.
        el("a", { class: "btn btn-you guide-go", href: next.get, target: "_blank", rel: "noopener", text: next.app ? "Download" : "What's new", onclick: () => ((taken = true), (away.textContent = "Close")) }),
      ),
    );
    mine.addEventListener("cancel", (event) => (event.preventDefault(), close()));
    mine.addEventListener("click", (event) => event.target === mine && close()); // a click beside the sheet
    sheet = mine;
    document.body.append(mine);
    mine.showModal();
    mine.querySelector(".guide-go").focus();
  }
  pill.addEventListener("click", open);

  return {
    open,
    known: () => known,
    /** Ask the server what it knows. A phone is not told, and an older server knows nothing: then nothing shows. */
    refresh: () => api("/api/new-version").then(heard, () => {}),
    set: (on) => send({ on }),
  };
}
