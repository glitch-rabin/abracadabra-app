// An app-owned sheet works in the Mac WebView, including above Settings.
// Resolve once, even on Escape. Edits stay here until the user accepts.
export function reviewSheet({title, detail, action, text, limit, required = true}) {
  const sheet = document.createElement("dialog");
  sheet.className = "review-sheet";
  sheet.setAttribute("aria-label", title);
  const add = (tag, content, parent = sheet) => {
    const elem = document.createElement(tag);
    if (content) elem.textContent = content;
    parent.append(elem);
    return elem;
  };
  add("h2", title);
  add("p", detail);
  const area = text !== undefined ? add("textarea") : null;
  if (area) {
    area.value = text;
    area.setAttribute("aria-label", title);
    area.spellcheck = true;
  }
  const foot = add("footer");
  const count = add("small","",foot);
  const cancel = add("button","Cancel",foot);
  const accept = add("button",action,foot);
  cancel.className = accept.className = "btn";
  const update = () => {
    const length = area?.value.length || 0;
    if (limit !== undefined) count.textContent = length.toLocaleString() + " / " + limit.toLocaleString();
    accept.disabled = Boolean(area && ((required && !area.value.trim()) || (limit !== undefined && length > limit)));
  };
  cancel.onclick = () => sheet.close("cancel");
  accept.onclick = () => sheet.close("accept");
  area?.addEventListener("input",update);
  update();
  return new Promise(resolve => {
    sheet.addEventListener("close", () => {
      sheet.remove();
      resolve(sheet.returnValue === "accept" ? area?.value ?? true : null);
    },{once:true});
    document.body.append(sheet);
    sheet.showModal();
    (area || cancel).focus();
  });
}

// Only use information already in the chosen scope. Drafting needs no network access.
export function contextDraft({global,existing,person,project,requests = []}) {
  const original = existing.trim();
  const sections = [original];
  if (global) {
    if (!original && person) sections.push("Address me as " + person + ".");
    if (!original) sections.push("Lead with the result. Tell me what you checked and what still needs a decision.");
  } else {
    if (!original) sections.push(project);
    const items = [...new Set(requests.map(t => t.trim()).filter(t=>t && !original.includes(t)))].slice(-3);
    if (items.length) sections.push("Recent requests for context\n" + items.map(t => "• " + t).join("\n"));
    else if (!original) sections.push("Goal\n\nAudience\n\nDecisions and constraints");
  }
  return sections.filter(Boolean).join("\n\n");
}
