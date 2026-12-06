import { useState } from "preact/hooks";
import type { ChatFile } from "../server/chat/contract";
import { messageFileDisplayName } from "./chat-view";
import { CloseIcon, ExternalIcon, ReloadIcon } from "./icons";
import { PreviewFrame } from "./PreviewFrame";
import { previewUrl } from "./requests/panes-url";

// プレビューはタブの 1 つとしてセルを占有する。会話へ戻るのはタブの切り替え。
// 再読み込みは同じ URL を作り直すだけ。配信は no-store なので常に最新が出る。
export function Preview(props: { paneId: string; file: ChatFile; onClose: () => void }) {
  const [reload, setReload] = useState(0);
  const url = previewUrl(props.paneId, props.file);
  const display = messageFileDisplayName(props.file.name, props.file.rootLabel);

  return (
    <div class="hwc-preview">
      <div class="hwc-preview-head">
        <span class="hwc-preview-name" title={props.file.name}>
          {display}
        </span>
        <button
          type="button"
          class="hwc-icon-button"
          aria-label="再読み込み"
          onClick={() => setReload((count) => count + 1)}
        >
          <ReloadIcon size={18} />
        </button>
        <a
          class="hwc-icon-button"
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label="新しいタブで開く"
        >
          <ExternalIcon size={18} />
        </a>
        <button
          type="button"
          class="hwc-icon-button"
          aria-label="プレビューを閉じる"
          onClick={props.onClose}
        >
          <CloseIcon size={18} />
        </button>
      </div>
      <PreviewFrame
        paneId={props.paneId}
        file={props.file}
        title={`${display} のプレビュー`}
        reload={reload}
      />
    </div>
  );
}
