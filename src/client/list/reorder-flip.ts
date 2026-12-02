// 並べ替えのブロック（見出しの束・アクティブの帯）は data-order-key を持つ。
export function orderSections(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-order-key]"));
}

// offsetTop はスクロール位置に影響されない。描き直す前後の差分だけを見る。
export function sectionOffsets(sections: readonly HTMLElement[]): Map<string, number> {
  const offsets = new Map<string, number>();
  for (const section of sections) {
    const key = section.dataset.orderKey;
    if (key !== undefined) offsets.set(key, section.offsetTop);
  }
  return offsets;
}

// 前の位置との差分を transform で戻してから滑らせる。動いたブロックは浮かせて見せる。
export function slideSections(
  sections: readonly HTMLElement[],
  from: ReadonlyMap<string, number>,
  liftedKey: string | null,
) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const section of sections) {
    const key = section.dataset.orderKey;
    const before = key === undefined ? undefined : from.get(key);
    if (before === undefined) continue;
    const delta = before - section.offsetTop;
    if (Math.abs(delta) < 1 || typeof section.animate !== "function") continue;

    const lifted = key === liftedKey;
    section.style.position = "relative";
    section.style.zIndex = lifted ? "2" : "1";
    if (lifted) section.dataset.reorderLifted = "true";
    const cleanup = () => {
      section.style.position = "";
      section.style.zIndex = "";
      delete section.dataset.reorderLifted;
    };
    const animation = section.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
      { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    animation.onfinish = cleanup;
    animation.oncancel = cleanup;
  }
}
