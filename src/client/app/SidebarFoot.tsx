import type { ComponentChildren } from "preact";
import { useCallback, useId, useRef, useState } from "preact/hooks";
import { ConnectionChip } from "../ConnectionChip";
import type { ConnectionStatus } from "../connection";
import { ChevronUpIcon } from "../icons";
import type { ProviderUsage } from "../../shared/usage";
import type { UsageDirection } from "../usage-direction";
import { usageLabel } from "../usage";
import { usePresence } from "../presence";
import { UsageFooter, UsageItems, UsageRows, UsageSheet } from "../UsageView";
import { FooterBrand } from "./Placeholders";

type Props = {
  usage: ProviderUsage[];
  usageDirection: UsageDirection;
  now: number;
  refreshing: boolean;
  onRefreshUsage: () => void;
  wide: boolean;
  connection: ConnectionStatus;
  actions: ComponentChildren;
};

// 一覧の足元。Usage は広い画面ではその場で行リストを広げ、狭い画面ではシートに出す。
// 広げた状態とシートの開閉は別の状態にして、窓の幅を変えたときに一方がもう一方を呼び出さない。
export function SidebarFoot(props: Props) {
  const { wide } = props;
  const [expanded, setExpanded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheet = usePresence(sheetOpen);
  const strip = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // 接続が正常でない間は、古いかもしれない値の代わりに接続の状態を見せる。
  const live = props.connection === "live";
  const showUsage = live && props.usage.length > 0;
  // 描画のたびに参照が変わると、Sheet は開き直してフォーカスを奪う（時計の更新で毎秒起きる）。
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const returnFocus = useCallback(() => strip.current?.focus(), []);
  // 開いたまま接続が途切れたらシートを閉じ、足元の「再接続中」を見せる。状態も戻さないと、
  // つながり直した時に勝手に開き直す。
  if (sheetOpen && !showUsage) setSheetOpen(false);

  return (
    <div class="hwc-sidebar-foot">
      {showUsage && wide ? (
        <div
          id={panelId}
          class="hwc-usage-panel"
          data-open={expanded ? "true" : undefined}
          inert={!expanded}
        >
          <div>
            <UsageRows providers={props.usage} now={props.now} direction={props.usageDirection} />
            <UsageFooter
              providers={props.usage}
              now={props.now}
              refreshing={props.refreshing}
              onRefresh={props.onRefreshUsage}
            />
          </div>
        </div>
      ) : null}
      <div class="hwc-foot-row">
        <span class="hwc-foot-brand">
          <FooterBrand />
        </span>
        <span class="hwc-foot-mid">
          {showUsage ? (
            <button
              ref={strip}
              type="button"
              class="hwc-usage-strip"
              aria-label={usageLabel(props.usage)}
              aria-expanded={wide ? expanded : undefined}
              aria-controls={wide ? panelId : undefined}
              aria-haspopup={wide ? undefined : "dialog"}
              data-open={wide && expanded ? "true" : undefined}
              onClick={() => (wide ? setExpanded((open) => !open) : setSheetOpen(true))}
            >
              <UsageItems
                providers={props.usage}
                now={props.now}
                direction={props.usageDirection}
              />
              {wide ? (
                <span class="hwc-usage-chevron">
                  <ChevronUpIcon />
                </span>
              ) : null}
            </button>
          ) : live ? null : (
            <ConnectionChip status={props.connection} />
          )}
        </span>
        <span class="hwc-foot-actions">{props.actions}</span>
      </div>
      {sheet.present ? (
        <UsageSheet
          open={sheetOpen}
          onExited={sheet.exited}
          providers={props.usage}
          now={props.now}
          direction={props.usageDirection}
          refreshing={props.refreshing}
          onRefresh={props.onRefreshUsage}
          onClose={closeSheet}
          returnFocus={returnFocus}
        />
      ) : null}
    </div>
  );
}
