/** One global keydown map for the page, and the rows shown in the Shortcuts panel. */
export function createKeys({ blocked = () => false } = {}) {
  const bindings = [];

  const typing = (target) => {
    if (!(target instanceof Element)) return false;
    if (target.closest('[contenteditable="true"]')) return true;
    if (target.tagName === "TEXTAREA") return true;
    if (target.tagName === "INPUT") return !["range", "file"].includes(target.type);
    return false;
  };

  document.addEventListener("keydown", (event) => {
    const isBlocked = blocked();
    const inField = typing(event.target);
    for (const binding of bindings) {
      if (isBlocked && !binding.allowBlocked) continue;
      if (!binding.whileTyping && inField) continue;
      if (!binding.test(event)) continue;
      if (binding.prevent !== false) event.preventDefault();
      binding.run(event);
      return;
    }
  });

  return {
    add(binding) {
      bindings.push({ whileTyping: false, prevent: true, allowBlocked: false, ...binding });
    },
  };
}

export function shortcutRows(agentNames = []) {
  const names = agentNames.slice(0, 6).join(", ");
  return [
    ["⌘K", "Find anything"],
    ["⌘,", "Settings"],
    ["⌘\\", "Toggle project canvas"],
    ["⌥⌘1 · ⌥⌘2 · ⌥⌘3", "One · Compare · Swarm"],
    ["⌥1–⌥6", names ? `Pick (One) or tick (Compare): ${names}` : "Pick (One) or tick (Compare)"],
    ["⌥0", "Tick all (Compare)"],
    ["↵ · ⇧↵", "Send · New line"],
    ["⌥↵", "Write it down: a note in a chat, a to-do in an empty chat"],
    ["⌘.", "Stop"],
    ["Esc", "Close the open menu, popover, sheet or finder"],
    ["@Name", "Also ask that agent, for this message only"],
  ];
}
