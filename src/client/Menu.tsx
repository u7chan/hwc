import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

export const MENU_ID = "hwc-operation-menu";
export const MENU_GAP = 4;
export const MENU_MARGIN = 8;
export const MENU_MIN_WIDTH = 220;

export type MenuPlacement = { top: number; right: number };
export type MenuSide = "below" | "above";
// 縦位置は side、横位置は align。end はトリガーの右端、start は左端にメニューの端を揃える。
export type MenuAlign = "start" | "end";

export function menuPlacement(
  rect: { top: number; bottom: number; left: number; right: number },
  viewport: { width: number; height: number },
  height: number,
  width = MENU_MIN_WIDTH,
  side: MenuSide = "below",
  align: MenuAlign = "end",
): MenuPlacement {
  const requested = side === "above" ? rect.top - MENU_GAP - height : rect.bottom + MENU_GAP;
  const top = Math.max(MENU_MARGIN, Math.min(requested, viewport.height - height - MENU_MARGIN));
  // 配置は right で持つので、start は左端から幅を足して右端に直す。
  const anchor = align === "start" ? rect.left + width : rect.right;
  const right = Math.max(
    MENU_MARGIN,
    Math.min(viewport.width - anchor, viewport.width - width - MENU_MARGIN),
  );
  return { top, right };
}

export type FlyoutPlacement = { top: number; left: number };

// 隣のカードの位置。inset はカードの上端から先頭の行までの高さで、先頭の行を親の項目の高さに
// 揃えるために引く。右に入らなければ左へ、どちらにも入らなければメニューに重ねて画面内へ寄せる。
// 高さが足りないときは上へずらし、それでも入らない分は CSS の max-height でカードの中を
// スクロールさせる。
export function flyoutPlacement(
  item: { top: number },
  menu: { left: number; right: number },
  viewport: { width: number; height: number },
  size: { width: number; height: number },
  inset: number,
): FlyoutPlacement {
  const requested = item.top - inset;
  const top = Math.max(
    MENU_MARGIN,
    Math.min(requested, viewport.height - size.height - MENU_MARGIN),
  );
  const after = menu.right + MENU_GAP;
  const before = menu.left - MENU_GAP - size.width;
  const left =
    after + size.width <= viewport.width - MENU_MARGIN
      ? after
      : before >= MENU_MARGIN
        ? before
        : Math.max(MENU_MARGIN, viewport.width - size.width - MENU_MARGIN);
  return { top, left };
}

type MenuProps = {
  label: string;
  trigger: HTMLElement;
  open: boolean;
  onClose: () => void;
  onExited?: () => void;
  closeOnScroll?: boolean;
  // 入力欄の下に置くメニューは上へ開く。同じ id を複数のメニューが持たないよう、
  // 呼び出し側が id を指定できるようにする。
  side?: MenuSide;
  // 左端のトリガーから開くメニューは start。end のままだと、左へはみ出して隣の領域に被さる。
  align?: MenuAlign;
  id?: string;
  children: ComponentChildren;
};

export function Menu(props: MenuProps) {
  const {
    trigger,
    open,
    onClose,
    onExited,
    closeOnScroll = false,
    side = "below",
    align = "end",
  } = props;
  const card = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<MenuPlacement>({
    top: MENU_MARGIN,
    right: MENU_MARGIN,
  });

  // 文言の折り返しや会話取得後の注記で大きさが変わるため、項目数から高さを推測しない。
  // トリガーは描画のあとに動く（分割セルの + は情報の読み込みや折り返しで動く）ので、
  // 開くたびに測り直す。mount 時の位置のままだと、動く前の + を基準に開いてしまう。
  useLayoutEffect(() => {
    const node = card.current;
    if (node === null) return;
    const measure = () => {
      const next = menuPlacement(
        trigger.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        node.offsetHeight,
        node.offsetWidth,
        side,
        align,
      );
      setPlacement((current) =>
        current.top === next.top && current.right === next.right ? current : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [trigger, side, align, open]);

  // 開いていたメニューが閉じたときだけ、フォーカスをトリガーへ戻す。閉じたまま最初に
  // 描画された回でも戻すと、触れてもいないトリガーにフォーカスの枠が出る。
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const node = card.current;
    if (node === null) return;
    if (open) {
      const first = node.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)');
      (first ?? node).focus({ preventScroll: true });
    } else if (
      wasOpen.current &&
      (node.contains(document.activeElement) || document.activeElement === document.body)
    ) {
      trigger.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open, trigger]);

  // CSS の完了を待ってから外す。動きを減らす設定では animation が無く、その場で外れる。
  useLayoutEffect(() => {
    if (open) return;
    let active = true;
    const animations = card.current?.getAnimations() ?? [];
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (active) onExited?.();
    });
    return () => {
      active = false;
    };
  }, [open, onExited]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const close = () => onClose();
    // トリガーを動かさない会話の自動追従や、メニュー内のスクロールでは閉じない。
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.contains(trigger)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    if (closeOnScroll) window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      if (closeOnScroll) window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, onClose, closeOnScroll, trigger]);

  return (
    <>
      {/* 面は全面を覆うので、ホイールは下の一覧ではなくこの面に当たる。スクロールの合図で
          閉じないと、アンカーが動かないまま一覧をスクロールできない。触れる端末は
          pointerdown で閉じるので、ここで見るのはホイールだけでよい。 */}
      {open ? <div class="hwc-menu-backdrop" onPointerDown={onClose} onWheel={onClose} /> : null}
      <div
        id={props.id ?? MENU_ID}
        ref={card}
        class="hwc-menu"
        data-open={open}
        data-side={side}
        role="menu"
        aria-label={props.label}
        aria-hidden={!open}
        inert={!open}
        tabIndex={-1}
        style={{ top: `${placement.top}px`, right: `${placement.right}px` }}
      >
        {props.children}
      </div>
    </>
  );
}
