import { placeOver } from "/ui/place.js";

/** The ⊕ menu in the box. This phase holds one item: Add a file or picture. */
export function createPlusMenu({ el, fill, icon, onFile }) {
  const menu = el("div", { id: "plus-menu", class: "plus-menu glass-pop", popover: "auto", role: "menu", "aria-label": "Add to your message" });
  document.body.append(menu);

  let anchorEl = null;

  menu.addEventListener("toggle", () => {
    const open = menu.matches(":popover-open");
    anchorEl?.setAttribute("aria-expanded", String(open));
  });

  function draw() {
    fill(
      menu,
      el(
        "button",
        {
          type: "button",
          class: "plus-item",
          role: "menuitem",
          onclick: () => {
            close();
            onFile?.();
          },
        },
        icon("clip", 15),
        el("span", { text: "Add a file or picture" }),
      ),
    );
  }

  function close() {
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  function open(anchor) {
    if (menu.matches(":popover-open")) {
      close();
      return;
    }
    anchorEl = anchor;
    draw();
    menu.showPopover();
    placeOver(menu, anchor);
    anchor?.setAttribute("aria-expanded", "true");
    menu.querySelector(".plus-item")?.focus();
  }

  window.addEventListener("resize", () => {
    if (menu.matches(":popover-open") && anchorEl?.isConnected) placeOver(menu, anchorEl);
  });

  return { open, close, isOpen: () => menu.matches(":popover-open") };
}
