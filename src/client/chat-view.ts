import type {
  ChatCompaction,
  ChatContext,
  ChatFile,
  ChatLink,
  ChatUsage,
} from "../server/chat/contract";
import { AGENT_LABELS, modelLabel, type ModelLabels } from "../shared/agents";
import type { DelegateInfo } from "../shared/delegate-message";
import type { LaunchNotice } from "../shared/launch-notice";
import { messageFileLabel } from "../shared/message-files";
import { MARKDOWN_MAX_LENGTH, markdownImageHrefs } from "./markdown/parse";
import { chatFileUrl, previewTextUrl, previewUrl } from "./requests/panes-url";

// チェックアウトのファイルの 1 行。path は根からの相対パスで、line は 1 始まり。
export type FileLine = { path: string; line: number };

// opener は押したリンク。プレビューを閉じたときの戻り先になる。
export type OpenLine = (target: FileLine, opener: HTMLElement) => void;

// 本文の相対パスのリンク 1 つの行き先。text は新しいタブ、html はプレビュー、image は
// 拡大ダイアログで、html と image はチップと同じ行き先になる。
export type MessageLinkSource = (
  | { kind: "text"; url: string }
  | { kind: "html"; url: string; file: ChatFile }
  | { kind: "image"; url: string; file: ChatFile }
) & {
  // ChatLink.line と同じ。
  line?: number;
  // line がチェックアウトのファイルのものなら持つ。url ではなくアプリ内のソース表示で開く。
  checkoutPath?: string;
};

// アプリ内で行を開けるのはチェックアウトだけなので、外の行は種類によらず新しいタブに任せる。
export function linkOpensNewTab(link: MessageLinkSource): boolean {
  return link.kind === "text" || (link.line !== undefined && link.checkoutPath === undefined);
}

// 行番号は destination にしか無いことが多い。リンクにすると destination が隠れるので、
// ラベルに書かれていなければ足す。
export function linkLineLabel(line: number | undefined, label: string): string {
  if (line === undefined || new RegExp(`(?::|#L)${line}(?!\\d)`).test(label)) return "";
  return `:${line}`;
}

// 本文の表記（href）から行き先を引く。一致しないリンクは原文のまま描かれる。
export function messageLinks(
  paneId: string,
  links: readonly ChatLink[] | undefined,
): ReadonlyMap<string, MessageLinkSource> | undefined {
  if (links === undefined || links.length === 0) return undefined;
  const sources = new Map<string, MessageLinkSource>();
  for (const link of links) {
    // rootLabel が無いのはチェックアウトのファイルだけで、アプリ内のプレビューはそこしか読まない。
    const jump = {
      ...(link.line === undefined ? {} : { line: link.line }),
      ...(link.line === undefined || link.rootLabel !== undefined
        ? {}
        : { checkoutPath: link.name }),
    };
    if (link.kind === "text") {
      sources.set(link.href, { kind: "text", url: previewTextUrl(paneId, link), ...jump });
      continue;
    }
    const file: ChatFile = {
      name: link.name,
      version: link.version,
      kind: link.kind,
      root: link.root,
      ...(link.rootLabel === undefined ? {} : { rootLabel: link.rootLabel }),
    };
    sources.set(link.href, {
      kind: link.kind,
      url: link.kind === "image" ? chatFileUrl(paneId, file) : previewUrl(paneId, file),
      file,
      ...jump,
    });
  }
  return sources;
}

export type MessageImageSource = { url: string; label: string };

// 本文の画像記法と一致した画像は、その位置に描く。裸のパスだけで拾った画像と、
// 解析しても image ノードにならなかった画像（フェンスの中・解析上限の外）は、
// 本文に位置が無いのでメッセージ末尾の一覧に残す。
export function splitInlineImages(
  paneId: string,
  text: string,
  files: readonly ChatFile[] | undefined,
): { images: Map<string, MessageImageSource>; rest: ChatFile[] } {
  const images = new Map<string, MessageImageSource>();
  const rest: ChatFile[] = [];
  const hasRefs = (files ?? []).some(
    (file) => file.kind === "image" && file.imageRefs !== undefined,
  );
  const drawn =
    hasRefs && text.length <= MARKDOWN_MAX_LENGTH ? markdownImageHrefs(text) : undefined;
  for (const file of files ?? []) {
    const refs =
      file.kind === "image" && file.imageRefs !== undefined && drawn !== undefined
        ? file.imageRefs.filter((ref) => drawn.has(ref))
        : [];
    if (refs.length === 0) {
      rest.push(file);
      continue;
    }
    const source = { url: chatFileUrl(paneId, file), label: messageFileLabel(file.name) };
    for (const ref of refs) images.set(ref, source);
  }
  return { images, rest };
}

// チップとプレビューの見出しに出す名前。根のラベルは表示だけに使い、title は
// 根からの相対パスを出す。同じベース名が別の根にあっても、押す前に見分けられる。
export function messageFileDisplayName(name: string, rootLabel: string | undefined): string {
  const label = messageFileLabel(name);
  return rootLabel === undefined ? label : `${label} · ${rootLabel}`;
}

// チップの種別欄。チェックアウトのファイルは既定なので、種別だけで足りる。
export function messageFileKindLabel(rootLabel: string | undefined): string {
  return rootLabel === undefined ? "HTML" : `HTML · ${rootLabel}`;
}

// pi の footer と同じ丸め。桁が上がる境目で単位を切り替える。
export function formatTokens(count: number): string {
  if (count < 1_000) return count.toString();
  if (count < 10_000) return `${(count / 1_000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1_000)}k`;
  if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  return `${Math.round(count / 1_000_000)}M`;
}

// 圧縮前の大きさは数として読ませる。ここだけ 3 桁区切りのままにする。
export function compactionLabel(compaction: ChatCompaction): string {
  if (compaction.tokensBefore === null) return "圧縮";
  return `${compaction.tokensBefore.toLocaleString("en-US")} tokens から圧縮`;
}

// 通知が運ぶ状態は CLI の文字列。知っている 3 つだけ読み替え、それ以外はそのまま見せる。
const TASK_STATUS: Record<string, { label: string; tone: "success" | "attention" | "neutral" }> = {
  completed: { label: "完了", tone: "success" },
  failed: { label: "失敗", tone: "attention" },
  stopped: { label: "停止", tone: "neutral" },
};

export function taskStatusView(status: string | undefined): {
  label: string;
  tone: "success" | "attention" | "neutral";
} {
  if (status === undefined) return { label: "通知", tone: "neutral" };
  return TASK_STATUS[status] ?? { label: status, tone: "neutral" };
}

// 別のペインのエージェントからの依頼と返却の見出し。返却の状態は、色だけに頼らず文言も添える。
// blocked は、委譲元の判断や入力がないと続けられない状態（src/server/mcp-protocol.ts の delegate_reply）。
export function delegateView(delegate: DelegateInfo): {
  noun: "依頼" | "返却";
  status: { label: string; tone: "success" | "attention" } | null;
} {
  if (delegate.kind === "request") return { noun: "依頼", status: null };
  return {
    noun: "返却",
    status:
      delegate.status === "completed"
        ? { label: "完了", tone: "success" }
        : { label: "判断待ち", tone: "attention" },
  };
}

// ここに無い code は、何も起動していない。
const LAUNCH_FAILURE_TITLES: Record<string, string> = {
  unknown_outcome: "起動できたか分かりません",
  pane_rename_failed: "名前を付けられませんでした",
};

export type LaunchView = { title: string; lines: string[]; tone: "success" | "attention" };

// 期待したロールで起動できたかを確かめる行。ロールを使わない起動は、成功でも色を分ける。
export function launchView(launch: LaunchNotice, labels: ModelLabels | null): LaunchView {
  if (!launch.launched) {
    const title = LAUNCH_FAILURE_TITLES[launch.code] ?? "起動できませんでした";
    return { title, lines: [launch.message], tone: "attention" };
  }
  const { agent, model, effort, role, requested, endpoint } = launch;
  const config = [
    AGENT_LABELS[agent],
    ...(endpoint === undefined ? [] : [endpoint]),
    model === null ? "CLI の既定" : modelLabel(agent, model, labels),
    ...(effort === null ? [] : [effort]),
  ].join(" · ");
  if (role !== null) return { title: `${role} ロールで起動`, lines: [config], tone: "success" };
  const reason =
    requested === null
      ? "ロールの指定がありません。"
      : `「${requested}」というロールがありません。`;
  return { title: "ロールなしで起動", lines: [config, reason], tone: "attention" };
}

export function contextPercent(context: ChatContext): number | null {
  const { tokens, window } = context;
  if (tokens === null || window === null || window <= 0) return null;
  return (tokens / window) * 100;
}

// pi は 90% 超を危険色にするが、hwc に危険な状態の文字色は無い。バーの長さでも差が出るので
// 段は 1 つに留める。段を増やすなら tokens.css の状態色を見直す。
export function contextTone(percent: number): "secondary" | "attention" {
  return percent > 70 ? "attention" : "secondary";
}

// 100% を超えても数値はそのまま出す。塗りだけをトラックの中に収める。
export function contextFill(percent: number): number {
  return Math.min(100, Math.max(0, percent));
}

// 材料がある分だけ出す。狭いときは「percent → tokens → ? → なし」の順に短くする。
export function contextText(context: ChatContext, narrow: boolean): string | null {
  const { tokens, window } = context;
  const percent = contextPercent(context);

  if (narrow) {
    if (percent !== null) return `${percent.toFixed(1)}%`;
    if (tokens !== null) return formatTokens(tokens);
    if (window !== null) return "?";
    return null;
  }

  if (tokens !== null && window !== null && percent !== null) {
    return `${formatTokens(tokens)}/${formatTokens(window)} (${percent.toFixed(1)}%)`;
  }
  if (tokens !== null) return `${formatTokens(tokens)}/?`;
  if (window !== null) return `?/${formatTokens(window)}`;
  return null;
}

export type ContextMeterView = {
  wide: string;
  narrow: string;
  percent: number | null;
  fill: number;
  tone: "secondary" | "attention";
};

// 1h プロンプトキャッシュの残り。期限は BFF が返した絶対時刻で、描画のたびにサーバーの
// 時計から引く。時間の表示だけで通信は増やさない（docs/adr/claude-integration.md）。
export type CacheView = {
  // 満了しているか。
  expired: boolean;
  // 入力欄・詳細パネルの値。例: `42:18`、満了後は `切れ`。
  wide: string;
  // 狭い表記。例: `42m`、1 分未満は秒、満了後は `切れ`。
  narrow: string;
};

// 期限が無い・不正なら出さない。1 分未満は秒で出し、満了後は「切れ」にする。
export function cacheView(expiresAt: number | null | undefined, now: number): CacheView | null {
  if (expiresAt === null || expiresAt === undefined || !Number.isFinite(expiresAt)) return null;
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { expired: true, wide: "切れ", narrow: "切れ" };
  const totalSeconds = Math.ceil(remainingMs / 1_000);
  if (totalSeconds < 60) {
    return {
      expired: false,
      wide: `0:${String(totalSeconds).padStart(2, "0")}`,
      narrow: `${totalSeconds}s`,
    };
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    expired: false,
    wide: `${minutes}:${String(seconds).padStart(2, "0")}`,
    narrow: `${minutes}m`,
  };
}

// 両方が不明なら何も出さない。片方だけ分かるなら分かる方を出す。
export function contextMeter(context: ChatContext | null): ContextMeterView | null {
  if (context === null) return null;
  const wide = contextText(context, false);
  const narrow = contextText(context, true);
  if (wide === null || narrow === null) return null;
  const percent = contextPercent(context);
  return {
    wide,
    narrow,
    percent,
    fill: percent === null ? 0 : contextFill(percent),
    tone: percent === null ? "secondary" : contextTone(percent),
  };
}

export function contextDetails(
  context: ChatContext,
  usage: ChatUsage | undefined,
): [string, string][] {
  const value = (n: number | null) => (n === null ? "不明" : n.toLocaleString("en-US"));
  const rows: [string, string][] = [
    ["使用量", value(context.tokens)],
    ["設定枠", value(context.window)],
  ];
  if (usage !== undefined) {
    rows.push(
      ["入力", value(usage.input)],
      ["出力", value(usage.output)],
      ["キャッシュ読取", value(usage.cacheRead)],
      ["キャッシュ書込", value(usage.cacheWrite)],
    );
    if (usage.reasoning !== null) rows.push(["推論", value(usage.reasoning)]);
  }
  return rows;
}
