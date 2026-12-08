import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { DragGhost } from "../DragGhost";
import { ChevronRightIcon } from "../icons";
import { adjacentBeforeKey, isOrderChange, reorderKeys } from "../order";
import { useOrderDrag, useOrderDropGuide } from "../order-drag";

// 定型文と委譲ロールの一覧。行を押すと開き、長押し・ドラッグ・上下キーで並べ替える。
export function OrderList<T>(props: {
  items: readonly T[];
  // 一覧の中で一意。改行を含まない。
  keyOf: (item: T) => string;
  labelOf: (item: T) => string;
  // 保存中。開くのも並べ替えるのも止める。
  busy: boolean;
  onOpen: (item: T) => void;
  // 保存できたら true。並びは items が差し替わるまで変えない。
  onReorder: (next: T[]) => Promise<boolean>;
  renderRow: (item: T) => ComponentChildren;
}) {
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const units = props.items.map((item) => ({ key: props.keyOf(item) }));

  const reorder = async (key: string, beforeKey: string | null) => {
    if (props.busy || !isOrderChange(units, key, beforeKey)) return;
    const byKey = new Map(props.items.map((item) => [props.keyOf(item), item]));
    const keys = reorderKeys([...byKey.keys()], key, beforeKey);
    if (!(await props.onReorder(keys.map((id) => byKey.get(id)!)))) return;
    setAnnouncement(
      `${props.labelOf(byKey.get(key)!)} を ${keys.indexOf(key) + 1} 番目に移動しました`,
    );
  };
  const orderDrag = useOrderDrag({
    units,
    scrollSelector: ".hwc-settings-scroll",
    onDrop: ({ key, beforeKey }) => void reorder(key, beforeKey),
  });
  const guide = useOrderDropGuide({
    units,
    drag: orderDrag.drag,
    orderKey: units.map((unit) => unit.key).join("\n"),
    root: listRef,
  });

  return (
    <>
      {/* 一覧の後ろに置かない。続く操作との間隔は、隣り合う指定で空けている。 */}
      <span class="hwc-visually-hidden" aria-live="polite">
        {announcement}
      </span>
      <div class="hwc-setting-group hwc-template-list" ref={listRef}>
        {props.items.map((item) => {
          const key = props.keyOf(item);
          return (
            <button
              key={key}
              type="button"
              class="hwc-template-row"
              data-order-key={key}
              data-dragging={orderDrag.drag?.key === key ? "true" : undefined}
              aria-disabled={props.busy}
              onClick={() => {
                if (!props.busy) props.onOpen(item);
              }}
              onPointerDown={(event) => {
                if (!props.busy) orderDrag.begin(key, props.labelOf(item))(event);
              }}
              onPointerMove={orderDrag.move}
              onPointerUp={orderDrag.up}
              onPointerCancel={orderDrag.cancel}
              onLostPointerCapture={orderDrag.lostCapture}
              onClickCapture={orderDrag.clickCapture}
              onContextMenu={orderDrag.contextMenu}
              aria-keyshortcuts="ArrowUp ArrowDown"
              onKeyDown={(event) => {
                if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const before = adjacentBeforeKey(units, key, event.key === "ArrowUp" ? -1 : 1);
                if (before !== undefined) void reorder(key, before);
              }}
            >
              {props.renderRow(item)}
              <ChevronRightIcon size={16} />
            </button>
          );
        })}
        {guide === null ? null : (
          <>
            <div class="hwc-order-drop" style={{ top: `${guide.top}px` }} aria-hidden="true" />
            <span class="hwc-order-drop-label" style={{ top: `${guide.top}px` }} aria-hidden="true">
              ここに移動
            </span>
          </>
        )}
        {orderDrag.drag === null ? null : <DragGhost label={orderDrag.drag.label} />}
      </div>
    </>
  );
}
