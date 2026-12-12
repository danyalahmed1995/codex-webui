/** Keep composer menus in the visible chat column, not behind the inspector. */
export function composerPopoverBounds(anchor: { left: number; right: number; width: number }, column: { left: number; right: number }, preferredWidth: number, align: "left" | "right" = "left") {
  const start = column.left + 8;
  const end = column.right - 8;
  const width = Math.max(1, Math.min(Math.max(anchor.width, preferredWidth), end - start));
  const desired = align === "right" ? anchor.right - width : anchor.left;
  return { left: Math.max(start, Math.min(desired, end - width)) - anchor.left, width };
}

export function fitComposerPopover(anchor: HTMLElement, menu: HTMLElement, preferredWidth: number, align: "left" | "right" = "left") {
  const column = anchor.closest(".codex-conversation-column");
  if (!column) return;
  const bounds = composerPopoverBounds(anchor.getBoundingClientRect(), column.getBoundingClientRect(), preferredWidth, align);
  Object.assign(menu.style, { left: bounds.left + "px", right: "auto", width: bounds.width + "px", minWidth: "0" });
}
