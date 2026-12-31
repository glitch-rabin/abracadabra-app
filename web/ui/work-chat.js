// Share the composer's layout and resize handling. The request controls never
// submit the form or replace the operator's unsent message.
export function createWorkChat({ $, el, icon, state, openWork, nameOf, openMenu }) {
  const current = () => state.rooms.find(r => r.id === state.roomId && r.workId && r.project);
  const usable = m => m.kind === "msg" && m.room === state.roomId &&
    m.from && m.from !== "you" && m.from !== "system" &&
    !m.failed && !m.stopped && !m.delegation && m.text?.trim();
  // Only the latest round can supply a reply. A folded alternative must never win
  // just because it finished last. Preserve an explicit choice for a split round.
  const choices = () => {
    const question = state.messages.findLast(m => m.kind==="msg" && m.from==="you");
    const relevant = m => usable(m) && (!question || (m.swarmRound || m.round)===question.id);
    // Don't prefill the previous question's answer while a new one is pending or failed.
    const last = state.messages.findLast(relevant);
    if (!last) return [];
    if (last.swarmRound) return [last];
    const same = last.round ? state.messages.filter(m => relevant(m) && m.round === last.round) : [last];
    const picked = same.filter(m => m.picked);
    return picked.length ? picked : same;
  };
  const author = m => nameOf?.(m.from) || m.from;

  function visit(room, options = {}) {
    const active = current();
    if (active && room.id === active.id && room.workId === active.workId && room.project === active.project) {
      openWork(room.project, room.workId, options);
    }
  }

  const title = el("span", { class: "work-chat-title" });
  const back = el("button", {
    type: "button", class: "work-chat-back",
    onclick: () => { const room = current(); if (room) visit(room); },
  }, icon("inbox", 14), "Inbox", icon("right", 11), title);
  const label = el("span");
  const review = el("button", {
    type: "button", class: "work-chat-review",
    onclick: () => {
      const room = current();
      if (!room) return;
      const options = choices();
      if (options.length > 1) {
        openMenu(review, options.map(m => ({
          label: author(m), hint: m.text.trim().slice(0,60),
          run: () => { if (choices().some(a => a.id === m.id)) visit(room, {review:true,reply:m.text}); }
        })));
        return;
      }
      visit(room, { review: true, reply: options[0]?.text || "" });
    },
  }, icon("edit", 13), label);
  const bar = el("div", {
    class: "work-chat", role: "group", "aria-label": "Linked request",
  }, back, review);

  function refresh() {
    const room = current();
    if (!room) {
      bar.remove();
      return;
    }
    const name = room.name || "Request";
    if (title.textContent !== name) {
      title.textContent = name;
      back.title = "Open in Inbox · " + name;
    }
    const options = choices();
    const answer = options[0];
    const action = options.length > 1 ? "Choose reply…" : answer?.picked ? "Review " + author(answer) + " reply" : answer ? "Review reply" : "Write reply";
    if (label.textContent !== action) {
      label.textContent = action;
      review.title = options.length > 1 ? "Choose which answer to review" : answer ? "Review the answer from " + author(answer) + " in Inbox" : "Write a draft in Inbox";
    }
    if (!bar.isConnected) $("#desk .surface").prepend(bar);
  }

  // Compare can finish out of order. Allow a specific answer or an excerpt to
  // become a draft without changing which response is picked for future turns.
  function replyAction(m, body) {
    const room = current();
    if (!room || !usable(m)) return null;
    return el("button", {
      type: "button", class: "act work-chat-use", "aria-label": "Draft reply from this answer",
      title: "Draft a reply from this answer or your selection",
      onmousedown: e => e.preventDefault(),
      onclick: () => {
        const selection = window.getSelection();
        const excerpt = selection && !selection.isCollapsed && body.contains(selection.anchorNode) &&
          body.contains(selection.focusNode) ? selection.toString().trim() : "";
        visit(room, { review: true, reply: excerpt || m.text });
      },
    }, icon("inbox", 13));
  }

  return { refresh, replyAction };
}
