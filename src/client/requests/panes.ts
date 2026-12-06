import type { PaneCloseAction } from "../../shared/pane-close";
import type { PermissionDecision } from "../../shared/confirmation";
import {
  encodeAttachmentName,
  FILENAME_HEADER,
  isStoredAttachmentName,
} from "../../shared/attachments";
import { parsePaneProcess, type PaneProcess } from "../../shared/panes";
import {
  CLOSE_TIMEOUT_MS,
  EXIT_TIMEOUT_MS,
  closeOutcome,
  client,
  paneParam,
  postStatus,
  withJson,
  type CloseOutcome,
  type PostStatusResult,
} from "../api";
import { attachmentUploadUrl } from "./panes-url";

export type InputBody = { text: string; submit: true; attachments?: string[] };

export function inputRequest(paneId: string, text: string, attachments: readonly string[] = []) {
  const json: InputBody =
    attachments.length === 0
      ? { text, submit: true }
      : { text, submit: true, attachments: [...attachments] };
  return { ...paneParam(paneId), json };
}

// シェルの前景プロセス。Herdr のイベントで降ってこないので、見えている間だけ読む。
export async function readPaneProcess(paneId: string, signal?: AbortSignal): Promise<PaneProcess> {
  const response = await client.api.panes[":id"].process.$get(paneParam(paneId), {
    init: { signal },
  });
  if (!response.ok) throw new Error(`process: ${response.status}`);
  const body = (await response.json()) as { process?: unknown };
  return parsePaneProcess(body.process);
}

export async function sendInput(
  paneId: string,
  text: string,
  attachments: readonly string[] = [],
  signal?: AbortSignal,
): Promise<void> {
  // BFF は application/json 以外を 415 で弾く。hc に JSON body を作らせる。
  const response = await client.api.panes[":id"].input.$post(
    inputRequest(paneId, text, attachments),
    { init: { signal } },
  );
  if (!response.ok) throw new Error(`input: ${response.status}`);
}

// 保存名はサーバが決める。status は失敗の理由を notice に伝えるためだけに返す。
export type UploadResult = { ok: true; name: string } | { ok: false; status: number };

export async function uploadAttachment(
  paneId: string,
  file: File,
  signal?: AbortSignal,
): Promise<UploadResult> {
  let encoded: string;
  try {
    encoded = encodeAttachmentName(file.name);
  } catch {
    // encodeURIComponent は孤立したサロゲートで投げる。名前が無い要求は送らない。
    return { ok: false, status: 0 };
  }
  // 型は拡張子で決まるので、Content-Type は送れたら送るだけ。空文字は送らない。
  const headers: Record<string, string> = { [FILENAME_HEADER]: encoded };
  if (file.type !== "") headers["content-type"] = file.type;

  let response: Response;
  try {
    response = await fetch(attachmentUploadUrl(paneId), {
      method: "POST",
      headers,
      body: file,
      signal,
    });
  } catch {
    // 通信の失敗と打ち切りは呼び出し側が signal で見分ける。
    return { ok: false, status: 0 };
  }
  if (!response.ok) return { ok: false, status: response.status };

  const body = (await response.json().catch(() => null)) as { name?: unknown } | null;
  const name = body?.name;
  if (typeof name !== "string" || !isStoredAttachmentName(name)) return { ok: false, status: 0 };
  return { ok: true, name };
}

// Esc を送るだけなら即座に返る。返らない経路でボタンを回し続けないよう切る。
export const STOP_TIMEOUT_MS = 8_000;

export async function stopAgent(paneId: string): Promise<void> {
  const response = await client.api.panes[":id"].stop.$post(paneParam(paneId), {
    headers: { "content-type": "application/json" },
    init: { signal: AbortSignal.timeout(STOP_TIMEOUT_MS) },
  });
  if (!response.ok) throw new Error(`stop: ${response.status}`);
}

// 409 confirmation_changed は、回答の直前に画面が変わっていてキーを送っていない。
// 送信結果が不明な失敗と分け、表示を読み直して押し直せるようにする。
export type FolderTrustAnswer = "answered" | "changed";

export function folderTrustAnswer(status: number): FolderTrustAnswer {
  if (status === 409) return "changed";
  if (status >= 400) throw new Error(`confirm-folder-trust: ${status}`);
  return "answered";
}

export async function confirmFolderTrust(paneId: string, id: string): Promise<FolderTrustAnswer> {
  const input = { ...paneParam(paneId), json: { id } };
  const response = await client.api.panes[":id"]["confirm-folder-trust"].$post(input, {
    init: { signal: AbortSignal.timeout(8_000) },
  });
  return folderTrustAnswer(response.status);
}

// 承認はサーバーが画面を読み直し、キーを 1 回だけ送って、ダイアログが消えるまで待つ。
// その待ち（最大 3 秒）と通信を覆う。
export const CONFIRM_PERMISSION_TIMEOUT_MS = 8_000;

export async function confirmPermission(
  paneId: string,
  id: string,
  decision: PermissionDecision,
): Promise<void> {
  const input = { ...paneParam(paneId), json: { id, decision } };
  const response = await client.api.panes[":id"]["confirm-permission"].$post(input, {
    init: { signal: AbortSignal.timeout(CONFIRM_PERMISSION_TIMEOUT_MS) },
  });
  if (!response.ok) throw new Error(`confirm-permission: ${response.status}`);
}

export async function focusAgent(paneId: string, signal?: AbortSignal): Promise<void> {
  // body は読まれないが、415 を避けて application/json を付ける。
  const response = await client.api.panes[":id"].focus.$post(paneParam(paneId), {
    headers: { "content-type": "application/json" },
    init: { signal },
  });
  if (!response.ok) throw new Error(`focus: ${response.status}`);
}

// Herdr への 1 往復だけ。BFF に届かない場合にダイアログが待ち続けないよう期限を置く。
export const RENAME_PANE_TIMEOUT_MS = 8_000;

export type RenamePaneResult = PostStatusResult;

// name が null なら名前を外す。表示は Herdr の既定（エージェント名など）に戻る。
export function renamePane(paneId: string, name: string | null): Promise<RenamePaneResult> {
  return postStatus(
    (signal) =>
      client.api.panes[":id"].rename.$post(withJson(paneParam(paneId), { name }), {
        init: { signal },
      }),
    RENAME_PANE_TIMEOUT_MS,
  );
}

// 失敗も戻り値で返す。呼び出し側は結果の反映を 1 回だけ行えばよい。
export async function closePane(paneId: string, action: PaneCloseAction): Promise<CloseOutcome> {
  try {
    const response = await client.api.panes[":id"][action].$post(paneParam(paneId), {
      headers: { "content-type": "application/json" },
      init: { signal: AbortSignal.timeout(action === "exit" ? EXIT_TIMEOUT_MS : CLOSE_TIMEOUT_MS) },
    });
    return closeOutcome(response.status);
  } catch {
    // 通信の失敗と打ち切りは、閉じられなかった結果として扱う。
    return "failed";
  }
}

// 画面のクリアは短いが、BFF に届かない場合にメニューが待ち続けないよう期限を置く。
export const CLEAR_OUTPUT_TIMEOUT_MS = 8_000;

// ペインが無いなら、消す対象も無い。close と同じく目的の状態には達している。
export async function clearPaneOutput(paneId: string): Promise<boolean> {
  try {
    const response = await client.api.panes[":id"]["clear-output"].$post(paneParam(paneId), {
      headers: { "content-type": "application/json" },
      init: { signal: AbortSignal.timeout(CLEAR_OUTPUT_TIMEOUT_MS) },
    });
    return response.ok || response.status === 404;
  } catch {
    return false;
  }
}
