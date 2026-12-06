import { createPortal, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

type SheetProps = {
  label: string;
  open: boolean;
  onClose: () => void;
  // 閉じるアニメーションが終わった合図。呼び出し側はこれで描画をやめる。
  onExited?: () => void;
  // 開く直前の activeElement は当てにしない。押してもフォーカスが当たらないブラウザがあり、
  // 隣のカードから切り替わったときは body になっている。
  returnFocus: () => void;
  children: ComponentChildren;
};

// 下から出るシート。showModal ではなく show で開く。showModal の dialog は top layer に居座り、
// viewport の端で透明な要素になるため、iOS のステータスバーがテーマの背景色を拾えなくなる。
// 背後を不活性にするのは showModal の仕事なので、代わりに #app を inert にする。
export function Sheet(props: SheetProps) {
  const { open, onClose, onExited, returnFocus } = props;
  const layer = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);

  // useEffect では Esc の受け口が表示より遅れ、unmount 後の解除も描画の後になる。
  // その間の Esc がメニューまで閉じたり、閉じたあとのメニューの Esc を奪ったりする。
  useLayoutEffect(() => {
    if (!open) return;
    const node = layer.current;
    if (node === null) return;
    if (!node.open) node.show();
    setAppInert(true);
    card.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 既定の cancel で dialog が自分で閉じると、描画とずれる。閉じるのは onClose だけにする。
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  // 閉じるアニメーションの間も背後を不活性のままにする。解くのはアニメーションの後。
  useLayoutEffect(() => {
    if (open) return;
    let active = true;
    const finish = () => {
      if (!active) return;
      const node = layer.current;
      const inside = node?.contains(document.activeElement) ?? false;
      // inert のままだと、戻したいフォーカスが入らない。
      setAppInert(false);
      node?.close();
      if (inside || document.activeElement === document.body) returnFocus();
      onExited?.();
    };
    // 動きを減らす設定では animation が無く、その場で外れる。
    const animations = card.current?.getAnimations() ?? [];
    if (animations.length === 0) finish();
    else void Promise.allSettled(animations.map((animation) => animation.finished)).then(finish);
    return () => {
      active = false;
    };
  }, [open, onExited, returnFocus]);

  // 親がアニメーションを待たずに外したときも、不活性と開いた状態を解いてフォーカスを戻す。
  useLayoutEffect(() => {
    const node = layer.current;
    return () => {
      setAppInert(false);
      if (node?.open !== true) return;
      const inside = node.contains(document.activeElement);
      node.close();
      if (inside || document.activeElement === document.body) returnFocus();
    };
  }, [returnFocus]);

  return createPortal(
    <dialog
      ref={layer}
      class="hwc-sheet-layer"
      data-open={open ? "true" : "false"}
      aria-label={props.label}
      aria-modal="true"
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

function setAppInert(inert: boolean) {
  const app = document.getElementById("app");
  if (app !== null) app.inert = inert;
}
