// A question with two answers, asked in the page's own window. The Mac app's window has no system box for
// that (a page's confirm() does nothing there), so the page brings its own.

/** Gives back `ask({ title, body, yes, no })`: a promise of true (the yes) or false (the no, or Esc). */
export function createConfirm({ el }) {
  let box = null;
  let settle = null;
  return function ask({ title, body, yes, no = "Cancel" }) {
    settle?.(false); // a question that was still open is answered with no
    return new Promise((resolve) => {
      const done = (value) => {
        settle = null;
        box?.close();
        box?.remove();
        box = null;
        resolve(value);
      };
      settle = done;
      box = el(
        "dialog",
        { id: "confirm", class: "confirm glass-pop", "aria-labelledby": "confirm-title" },
        el("h2", { id: "confirm-title", text: title }),
        el("p", { text: body }),
        el(
          "div",
          { class: "confirm-keys" },
          el("button", { type: "button", class: "btn confirm-no", text: no, onclick: () => done(false) }),
          el("button", { type: "button", class: "btn btn-you confirm-yes", text: yes, onclick: () => done(true) }),
        ),
      );
      box.addEventListener("cancel", (event) => {
        event.preventDefault(); // Esc is the no
        done(false);
      });
      document.body.append(box);
      box.showModal();
      box.querySelector(".confirm-no").focus(); // Return alone never says yes
    });
  };
}
