import type { AgentStatus, PaneState, WorkspaceState } from "../server/herdr/state";
import type { PullRequest, PullRequestState } from "../shared/pull-request";

// 端末タイトルの先頭にはエージェント自身の印が付く（`π - hwc` / `OC | title`）。
// Provider は詳細のアイコンで分かるので、名前からは印を落とす。形が違えばそのまま使う。
function titleText(title: string | null): string | null {
  if (title === null) return null;
  const text = title
    .replace(/^π\s*-\s*/, "")
    .replace(/^OC\s*\|\s*/i, "")
    .trim();
  return text === "" ? null : text;
}

// タブ・一覧の 1 段目で同じ名前を出す。label は Herdr で付けた作業名、agent は Herdr の
// 検出名、title は端末のタイトル。端末タイトルは同じリポジトリのペインで同じ値になるので、
// 名前が無いペインだけエージェント種別、それも無ければタイトルに倒す。エージェントの
// いないペインはシェル。ID は詳細ヘッダと読み上げに任せ、名前には出さない。
export function paneDisplayName(pane: PaneState): string {
  return pane.label ?? pane.agent ?? titleText(pane.title) ?? "シェル";
}

// Herdr が linked worktree に付ける `worktree-` は、ワークツリーであることを示すだけで、
// その役目は一覧の記号とリポジトリの束が持つ。狭いタブやセル、一覧の行では前置きに幅を
// 食われて呼び名が隠れるので、表示だけ落とす。TUI と照合するフルは title と aria に残す。
const WORKTREE_PREFIX = "worktree-";

// ブランチも Herdr の linked worktree では `worktree/<name>` になる。スペース名と同じく
// 表示だけ落とし、PR の取得やメニューに使うフルは変えない。
const WORKTREE_BRANCH_PREFIX = "worktree/";

export function shortenSpaceName(workspace: WorkspaceState): string {
  const label = workspace.label;
  if (workspace.worktree?.isLinkedWorktree !== true || !label.startsWith(WORKTREE_PREFIX)) {
    return label;
  }
  const rest = label.slice(WORKTREE_PREFIX.length);
  return rest === "" ? label : rest;
}

export function shortenBranchName(workspace: WorkspaceState, branch: string): string {
  if (workspace.worktree?.isLinkedWorktree !== true) return branch;
  if (!branch.startsWith(WORKTREE_BRANCH_PREFIX)) return branch;
  const rest = branch.slice(WORKTREE_BRANCH_PREFIX.length);
  return rest === "" ? branch : rest;
}

// 一覧の行・タブ・ドラッグ中の見出しは、同じペインに同じ名前を出す。場所は帯とタブ列が
// 言うので、名前から場所の部分を落とす。端末タイトルしか名前の無いペインは、その値が
// ワークツリー名そのものになる。残りが空になったらスペース名の省略形に揃え、別名や
// 関係ない名前はそのまま返す。
export function shortenPaneName(name: string, workspace: WorkspaceState): string {
  const rest = dropPlace(workspace.label, name);
  return rest === workspace.label ? shortenSpaceName(workspace) : rest;
}

export type PlaceChip = {
  // 作成元スペース。チップを出さないときは placeChip が null を返す。
  parent: string;
};

// セル見出しに出す場所。現在のスペースはタブ列が言うので、作成元だけを返す。
// 作成元が無い・空・いまのスペースと同じなら、繰り返しになるのでチップごと出さない
// （null）。見出しからペイン名を落としたので、親がペイン名と同じでも意味を持つ。
export function placeChip(parentSpaceName: string | null, spaceName: string): PlaceChip | null {
  if (parentSpaceName === null || parentSpaceName === "" || parentSpaceName === spaceName) {
    return null;
  }
  return { parent: parentSpaceName };
}

export type TabLabel = {
  // 複数スペースのペインが並ぶときだけ、現在のスペース名。1 スペースなら null。
  space: string | null;
  name: string;
};

// タブの名前。複数スペースのペインが並ぶときだけ、現在のスペースを前置きする。
// 名前がスペース名と同じ（リンクされた worktree の `worktree-foo` → `foo` など）なら
// 繰り返さない。幅に合わせた省略は、space と name を別の span にした CSS が行う。
export function tabLabel(space: string, name: string, multiSpace: boolean): TabLabel {
  return { space: multiSpace && space !== "" && space !== name ? space : null, name };
}

// タブの 2 つの span と、ドラッグ中のゴーストを同じ 1 本の文字列にする。
export function tabLabelText(label: TabLabel): string {
  return label.space === null ? label.name : `${label.space} › ${label.name}`;
}

// 名前の区切り。場所の名前は別に出すので、名前からは場所の部分と一緒に落とす。
const SEPARATOR = /[\s._/·:-]/;
const LEADING_SEPARATORS = /^[\s._/·:-]+/;
const TRAILING_SEPARATORS = /[\s._/·:-]+$/;

// 一覧の行・タブ・ドラッグ中の見出しは、どれも場所の名前を別に持つ。名前の中で同じ場所を
// 繰り返すと、識別に使える幅が減る。区切りを挟んで始まる / 終わるときだけ落とし、残りが
// 空なら元のラベルを使う。区切りを要求するのは、同じ文字で始まるだけの別の名前を短く
// しないため。
function dropPlace(label: string, name: string): string {
  const place = label.trim();
  if (place === "" || name.length <= place.length) return name;
  const lower = name.toLowerCase();
  const target = place.toLowerCase();
  if (lower.startsWith(target) && SEPARATOR.test(name.charAt(place.length))) {
    const rest = name.slice(place.length).replace(LEADING_SEPARATORS, "");
    if (rest !== "") return rest;
  }
  const before = name.charAt(name.length - place.length - 1);
  if (lower.endsWith(target) && SEPARATOR.test(before)) {
    const rest = name.slice(0, name.length - place.length).replace(TRAILING_SEPARATORS, "");
    if (rest !== "") return rest;
  }
  return name;
}

// メニューに出すときは末尾を残す。パスは末尾で場所を見分けるので、先頭を削る。
// コピーする値は省略しない。
export function shortenPath(path: string, max = 36): string {
  const chars = Array.from(path);
  if (chars.length <= max) return path;
  const tail = chars.slice(-(max - 1)).join("");
  const boundary = tail.indexOf("/");
  return `…${boundary < 0 ? tail : tail.slice(boundary)}`;
}

export type StatusTone = "active" | "attention" | "success" | "neutral";

export function statusTone(status: AgentStatus): StatusTone {
  switch (status) {
    case "working":
      return "active";
    case "blocked":
      return "attention";
    case "done":
      return "success";
    default:
      return "neutral";
  }
}

export type PullRequestTone = "open" | "merged";

// 一覧のチップは open と merged にだけ出す。closed は作業の現在地でも終わりでもないので、
// 何も出さない。
export function pullRequestTone(state: PullRequestState): PullRequestTone | null {
  switch (state) {
    case "OPEN":
      return "open";
    case "MERGED":
      return "merged";
    default:
      return null;
  }
}

// 記号だけでは状態が伝わらない読み上げのために、merged のときだけ言葉を添える。
export function pullRequestLabel(pullRequest: PullRequest): string {
  return pullRequest.state === "MERGED"
    ? `PR #${pullRequest.number}（マージ済み）を GitHub で開く`
    : `PR #${pullRequest.number} を GitHub で開く`;
}

export function statusLabel(status: AgentStatus): string {
  switch (status) {
    case "working":
      return "実行中";
    case "blocked":
      return "要対応";
    case "done":
      return "完了";
    case "idle":
      return "待機";
    default:
      return "不明";
  }
}

export type AgentGlyph = "pi" | "claude" | "codex" | "opencode" | "agy" | "generic";

// 一覧のアイコンを決める。opencode は "pi" を含まないが、順序に依存しないよう先に見る。
export function agentGlyph(agent: string | null): AgentGlyph {
  const name = (agent ?? "").toLowerCase();
  if (name.includes("opencode")) return "opencode";
  // Herdr の kind は `agy`。短い名前は部分一致にせず、他の名前に紛れないようにする。
  if (name === "agy" || name.includes("antigravity")) return "agy";
  if (name.includes("claude") || name.includes("anthropic")) return "claude";
  if (name.includes("codex") || name.includes("openai") || name.includes("gpt")) return "codex";
  if (
    name === "pi" ||
    name.startsWith("pi-") ||
    name.startsWith("pi ") ||
    name.includes("coding-agent")
  ) {
    return "pi";
  }
  return "generic";
}
