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

// 滑っている途中のブロック。次の演出はこの見た目の位置から始め、古い演出を置き換える。
const sliding = new WeakMap<HTMLElement, Animation>();

// offsetTop は進行中の transform を含まない。見た目の位置には、いまのずれを足す。
function currentShift(section: HTMLElement): number {
  if (!sliding.has(section)) return 0;
  const transform = getComputedStyle(section).transform;
  return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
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
    const delta = before + currentShift(section) - section.offsetTop;
    sliding.get(section)?.cancel();
    if (Math.abs(delta) < 1 || typeof section.animate !== "function") continue;

    const lifted = key === liftedKey;
    section.style.position = "relative";
    section.style.zIndex = lifted ? "2" : "1";
    if (lifted) section.dataset.reorderLifted = "true";
    const animation = section.animate(
      [{ transform: `translateY(${delta}px)` }, { transform: "none" }],
      { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    sliding.set(section, animation);
    // 置き換えた古い演出の終わりで、新しい演出の浮きを消さない。
    const cleanup = () => {
      if (sliding.get(section) !== animation) return;
      sliding.delete(section);
      section.style.position = "";
      section.style.zIndex = "";
      delete section.dataset.reorderLifted;
    };
    animation.onfinish = cleanup;
    animation.oncancel = cleanup;
  }
}
