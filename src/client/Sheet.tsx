import { createPortal, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

type SheetProps = {
  label: string;
  onClose: () => void;
  children: ComponentChildren;
};

// 下から出るシート。メニューの上に重ねるので、メニューより先に Esc を受ける。
export function Sheet(props: SheetProps) {
  const card = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      props.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [props.onClose]);

  return createPortal(
    <div class="hwc-sheet-layer">
      {/* pointerdown で閉じると、指を離した位置の下のメニュー項目に click が届く。 */}
      <div class="hwc-sheet-scrim" onClick={props.onClose} />
      <div
        ref={card}
        class="hwc-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        tabIndex={-1}
      >
        {props.children}
      </div>
    </div>,
    document.body,
  );
}
