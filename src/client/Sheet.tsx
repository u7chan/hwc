import { createPortal, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

type SheetProps = {
  label: string;
  onClose: () => void;
  // 開く直前の activeElement は当てにしない。押してもフォーカスが当たらないブラウザがあり、
  // 隣のカードから切り替わったときは body になっている。
  returnFocus: () => void;
  children: ComponentChildren;
};

// 下から出るシート。showModal で背後（開いたままのメニューを含む）を inert にする。
// aria-modal だけでは、Shift+Tab で背後のメニュー項目へ抜けて押せてしまう。
export function Sheet(props: SheetProps) {
  const { onClose, returnFocus } = props;
  const layer = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);

  // useEffect では Esc の受け口が表示より遅れ、unmount 後の解除も描画の後になる。
  // その間の Esc がメニューまで閉じたり、閉じたあとのメニューの Esc を奪ったりする。
  useLayoutEffect(() => {
    const node = layer.current;
    if (node === null) return;
    node.showModal();
    card.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 既定の cancel で dialog が自分で閉じると、描画とずれる。閉じるのは onClose だけにする。
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const inside = node.contains(document.activeElement);
      // modal のままだと背後が inert で、戻したいフォーカスが入らない。
      node.close();
      if (inside || document.activeElement === document.body) returnFocus();
    };
  }, [onClose, returnFocus]);

  return createPortal(
    <dialog
      ref={layer}
      class="hwc-sheet-layer"
      aria-label={props.label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {/* pointerdown で閉じると、指を離した位置の下のメニュー項目に click が届く。 */}
      <div class="hwc-sheet-scrim" onClick={onClose} />
      <div ref={card} class="hwc-sheet" tabIndex={-1}>
        {props.children}
      </div>
    </dialog>,
    document.body,
  );
}
