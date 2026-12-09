import { parseProjectList, type ProjectList } from "../../shared/projects";
import { parseFileDiff, type FileDiff } from "../../shared/file-diff";
import { parseFileTree, type FileTreeListing } from "../../shared/file-tree";
import type { PreviewWarning } from "../../shared/message-files";
import { client, paneParam } from "../api";
import { toPaneRead, type OutputRead } from "./panes-decode";
import { previewUrl } from "./panes-url";

// 1 回に読む行数。スマホの画面に収まる範囲に留め、全文は端末で読む。
export const OUTPUT_LINES = 200;
// 表示中のペインを読み直す間隔。状態の変化は SSE でも届くが、端末の出力は届かない。
export const OUTPUT_POLL_MS = 2_000;

// ツリーの 1 ディレクトリと、1 ファイルの差分の取得の期限。無応答のまま画面が固まらないようにする。
const FILE_READ_TIMEOUT_MS = 10_000;

// ツリーの 1 ディレクトリ。path は根からの相対パスで、空なら根。
// 取得できない理由（根が無い・根の外）は区別せず、画面は 1 行の失敗表示にする。
export async function readFileTree(
  paneId: string,
  path: string,
  signal: AbortSignal,
): Promise<FileTreeListing | null> {
  try {
    const input = { ...paneParam(paneId), query: { path } };
    const response = await client.api.panes[":id"].tree.$get(input, {
      init: { signal: AbortSignal.any([signal, AbortSignal.timeout(FILE_READ_TIMEOUT_MS)]) },
    });
    if (!response.ok) return null;
    return parseFileTree(await response.json());
  } catch {
    return null;
  }
}

// ファイルの、最後のコミットとの差分。読めない理由（根が無い・配信しないファイル・時間切れ）は
// 区別せず null にする。差分は読めなくてもプレビューは出せるので、失敗は画面に出さない。
export async function readFileDiff(
  paneId: string,
  path: string,
  signal: AbortSignal,
): Promise<FileDiff | null> {
  try {
    const input = { ...paneParam(paneId), query: { path } };
    const response = await client.api.panes[":id"].diff.$get(input, {
      init: { signal: AbortSignal.any([signal, AbortSignal.timeout(FILE_READ_TIMEOUT_MS)]) },
    });
    if (!response.ok) return null;
    return parseFileDiff(await response.json());
  } catch {
    return null;
  }
}

// iframe に出す前に、配信できないスクリプトを読み込む HTML かをヘッダーだけで確かめる。
// hc は HEAD を出せないので、この 1 本だけ素の fetch を使う。親ページと同じオリジンから
// 送るので、sandbox の iframe とは別経路でヘッダーを読める。失敗と期限切れは案内を出さない。
export async function probePreviewWarning(
  paneId: string,
  file: { root: number; name: string },
  signal: AbortSignal,
): Promise<PreviewWarning | null> {
  try {
    const response = await fetch(previewUrl(paneId, file), { method: "HEAD", signal });
    if (!response.ok) return null;
    // 未知の値は無視する。クライアントが知っている案内だけを出す。
    return response.headers.get("x-hwc-preview-warning") === "script" ? "script" : null;
  } catch {
    return null;
  }
}

export function outputQuery(lines: number = OUTPUT_LINES) {
  return { source: "recent" as const, lines: String(lines) };
}

export function outputRequest(paneId: string) {
  return { ...paneParam(paneId), query: outputQuery() };
}

export async function readOutput(paneId: string, signal?: AbortSignal): Promise<OutputRead> {
  const response = await client.api.panes[":id"].output.$get(outputRequest(paneId), {
    init: { signal },
  });
  if (!response.ok) throw new Error(`output: ${response.status}`);
  const read = toPaneRead(await response.json(), paneId);
  if (read === null) throw new Error("output: unexpected body");
  return read;
}

// プロジェクト候補は、入力欄から選ぶときにだけ読む。失敗は候補なしではなく
// ダイアログの再試行に回すため、null に畳んで返す。
export async function readProjects(
  paneId: string,
  signal?: AbortSignal,
): Promise<ProjectList | null> {
  try {
    const response = await client.api.panes[":id"].projects.$get(paneParam(paneId), {
      init: { signal },
    });
    if (!response.ok) return null;
    return parseProjectList(await response.json());
  } catch {
    return null;
  }
}
