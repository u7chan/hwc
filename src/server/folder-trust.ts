import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { supportsFolderTrust, type FolderTrustAgent } from "../shared/agents";
import type { PaneInteraction } from "../shared/confirmation";
import { type DetectionScreen, detectionScreen } from "./detection-screen";
import type { PaneClient } from "./herdr/panes";
import type { PaneState, WorkspaceState } from "./herdr/state";

// Herdr が管理する linked worktree は、hwc が切って同じリポジトリで作業を続けるチェックアウト。
// 中の cwd で起動するときだけ、フォルダ信頼確認を出さずに信頼済みで起動する
// （docs/adr/antigravity-integration.md）。本体のチェックアウトも `managed` になるが、linked
// worktree ではないので対象外。どのチェックアウトを信頼してよいかを返す。
export function trustedCheckoutOnLaunch(
  workspace: Pick<WorkspaceState, "worktree">,
): string | null {
  const worktree = workspace.worktree;
  if (worktree?.managed !== true || worktree.isLinkedWorktree !== true) return null;
  return worktree.checkoutPath ?? null;
}

// 起動する cwd が信頼してよいチェックアウトの中か。リンクや `..` を字句で畳むと、チェックアウトの
// 中に見える外へのリンクを信頼してしまうので、OS の実体解決で比べる（Node の JS 実装の
// realpathSync も `..` を畳む）。どちらかを解決できなければ信頼しない側に倒す。
export function isInsideCheckout(directory: string, checkout: string): boolean {
  if (!isAbsolute(directory) || !isAbsolute(checkout)) return false;
  let root: string;
  let target: string;
  try {
    root = realpathSync.native(checkout);
    target = realpathSync.native(directory);
  } catch {
    return false;
  }
  return target === root || target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

const CODEX_DISCLOSURE =
  "Trust this folder? Codex can read, edit, and run files here, subject to your permission settings. " +
  "Folder settings can run code automatically, even without a model request. " +
  "Continue only if you trust these files. Your trust decision will be saved.";
const CODEX_ROOT_WARNING =
  "Note: You’re in a subdirectory of a Git project. Trusting will apply to the repository root:";

const PI_TITLE = "Trust project folder?";
const PI_DISCLOSURE =
  "This allows pi to load .pi settings and resources, install missing project packages, and execute project extensions.";
const PI_FOOTER = "↑↓ navigate  enter select  escape/ctrl+c cancel";
const PI_PARENT = /^Trust parent folder \((.+)\)$/;

const AGY_WORKSPACE = "Accessing workspace:";
const AGY_TITLE = "Do you trust the contents of this project?";
const AGY_DISCLOSURE = "Antigravity CLI requires permission to read, edit, and execute files here.";
const AGY_SELECTED = "> Yes, I trust this folder";
const AGY_CANCEL = "No, exit";
const AGY_FOOTER = "↑/↓ Navigate · enter Confirm";
// フッターの下に右寄せで出る status line。モデルや mode が変わるので本文は固定しない。
// 起動直後は mode がまだ出ず、`Gemini 4 Neon · high` のように区切りが 1 つだけになる。
const AGY_STATUS = /^[^·]+ · [^·]+(?: · [^·]+)*$/;

const CLAUDE_TITLE = "Accessing workspace:";
const CLAUDE_DISCLOSURE =
  "Quick safety check: Is this a project you created or one you trust? (Like your own code, " +
  "a well-known open source project, or work from your team). If not, take a moment to review " +
  "what's in this folder first. Claude Code'll be able to read, edit, and execute files here.";
const CLAUDE_HOME = "This is your home folder, so Yes lasts for this session only.";
const CLAUDE_GUIDE = "Security guide";
const CLAUDE_REPOSITORY = "This folder is part of the repository at:";
const CLAUDE_REPOSITORY_NOTE =
  "Saying yes trusts that whole repository, including anything added there later, " +
  "and its settings can run commands.";
const CLAUDE_EXIT = "No, exit";
const CLAUDE_TRUST = "Yes, I trust this folder";
const CLAUDE_TRUST_REPOSITORY = "Yes, I trust this folder and its repository";
// 2.1.335 は Enter / Esc、2.1.341 では小文字の enter / esc になった。
const CLAUDE_FOOTERS = new Set([
  "Enter to confirm · Esc to cancel",
  "enter to confirm · esc to cancel",
]);
const CLAUDE_CURSOR = "❯ ";

const FOCUS_POLL_INTERVAL_MS = 100;
const FOCUS_TIMEOUT_MS = 2_000;

function fullPath(text: string): boolean {
  // 省略されたパスや折り返しから信頼対象を推測すると、画面に示す承認範囲がずれてしまう。
  const control = [...text].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
  return isAbsolute(text) && !control && !text.includes("…") && !text.includes("...");
}

// 端末幅で折り返された本文を、行数に依存せず 1 行として比べる。
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function parseCodexFolderTrust(text: string): { directory: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] !== "Folder access" || !fullPath(lines[1] ?? "")) return null;
  const selected = lines.indexOf("› 1. Trust and continue");
  if (selected < 2 || lines.slice(2, selected).join(" ") !== CODEX_DISCLOSURE) return null;
  const cancel = lines[selected + 1];
  const footer = lines[selected + 2];
  if (
    !/^2\. (?:Quit|Back to Agent Command Center|Keep current directory)$/.test(cancel ?? "") ||
    !/^enter continue · esc (?:quit|back|cancel)$/.test(footer ?? "")
  )
    return null;

  const tail = lines.slice(selected + 3);
  if (tail.length === 0) return { directory: lines[1]! };
  const directory = tail.at(-1)!;
  if (tail.slice(0, -1).join(" ") !== CODEX_ROOT_WARNING || !fullPath(directory)) return null;
  return { directory };
}

function parseAgyFolderTrust(text: string): { directory: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const start = lines.lastIndexOf(AGY_WORKSPACE);
  if (start === -1) return null;
  const directory = lines[start + 1] ?? "";
  if (!fullPath(directory)) return null;

  const selected = lines.indexOf(AGY_SELECTED, start + 2);
  if (selected === -1) return null;
  // パスと選択肢の間を丸ごと比べる。パスが折り返された続きもここに入るので、
  // 完全なパスを 1 行で読めない画面は承認しない。
  const prompt = lines.slice(start + 2, selected);
  if (oneLine(prompt.join(" ")) !== oneLine(`${AGY_TITLE} ${AGY_DISCLOSURE}`)) return null;
  if (lines[selected + 1] !== AGY_CANCEL) return null;
  if (oneLine(lines[selected + 2] ?? "") !== AGY_FOOTER) return null;

  const tail = lines.slice(selected + 3);
  if (tail.length > 1) return null;
  if (tail.length === 1 && !AGY_STATUS.test(tail[0]!)) return null;
  return { directory };
}

function parsePiProjectTrust(text: string): { directory: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !/^─+$/.test(line));
  // 確認は起動直後の画面の末尾に描かれる。上にはシェルが打った起動コマンドの行が残るので、
  // 画面の先頭ではなく、最後に現れたタイトルから下を確認として読む。
  const start = lines.lastIndexOf(PI_TITLE);
  if (start === -1) return null;
  const prompt = lines.slice(start);
  const directory = prompt[1] ?? "";
  if (!fullPath(directory)) return null;

  const selected = prompt.indexOf("→ Trust");
  // 選択中の文言をそのまま比べる。既定は「Trust」で、それ以外は端末での操作に任せる。
  if (selected < 2 || prompt.findIndex((line) => line.startsWith("→ ")) !== selected) return null;
  if (oneLine(prompt.slice(2, selected).join(" ")) !== PI_DISCLOSURE) return null;

  // フッターより下に出力が続くなら、回答済みの確認が残っているだけ。
  const tail = prompt.slice(selected + 1);
  if (oneLine(tail.at(-1) ?? "") !== oneLine(PI_FOOTER)) return null;
  const options = tail.slice(0, -1);
  if (options.length < 4) return null;
  if (options.at(-1) !== "Do not trust (this session only)") return null;
  if (options.at(-2) !== "Do not trust") return null;
  if (options.at(-3) !== "Trust (this session only)") return null;
  // 親フォルダの選択肢は cwd とは別の場所を指す。信頼対象は cwd だけなので、形だけを確かめる。
  const parent = PI_PARENT.exec(oneLine(options.slice(0, -3).join(" ")));
  if (parent === null || !fullPath(parent[1]!)) return null;

  return { directory };
}

function readClaudeFolderTrust(text: string): { directory: string; trustFocused: boolean } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !/^─+$/.test(line));
  const start = lines.lastIndexOf(CLAUDE_TITLE);
  if (start === -1) return null;
  const directory = lines[start + 1] ?? "";
  if (!fullPath(directory)) return null;
  const guide = lines.indexOf(CLAUDE_GUIDE, start + 2);
  if (guide === -1) return null;
  // 事前許可・hooks・MCP などの警告が本文に足された確認は、カードに出せないので答えない。
  const prompt = oneLine(lines.slice(start + 2, guide).join(" "));
  if (prompt !== CLAUDE_DISCLOSURE && prompt !== `${CLAUDE_DISCLOSURE} ${CLAUDE_HOME}`) return null;

  // フッターより下に出力が続くなら、回答済みの確認が残っているだけ。
  if (lines.length < guide + 4 || !CLAUDE_FOOTERS.has(lines.at(-1) ?? "")) return null;
  const between = lines.slice(guide + 1, -3);
  let scope = directory;
  let label = CLAUDE_TRUST;
  if (between.length > 0) {
    // 別のリポジトリの中（git worktree を含む）では、信頼はリポジトリ全体に及ぶ。
    const repository = between[1] ?? "";
    if (between[0] !== CLAUDE_REPOSITORY || !fullPath(repository)) return null;
    if (oneLine(between.slice(2).join(" ")) !== CLAUDE_REPOSITORY_NOTE) return null;
    scope = repository;
    label = CLAUDE_TRUST_REPOSITORY;
  }
  const [exit, trust] = lines.slice(-3, -1);
  if (exit === `${CLAUDE_CURSOR}${CLAUDE_EXIT}` && trust === label) {
    return { directory: scope, trustFocused: false };
  }
  if (exit === CLAUDE_EXIT && trust === `${CLAUDE_CURSOR}${label}`) {
    return { directory: scope, trustFocused: true };
  }
  return null;
}

export function parseFolderTrust(
  agent: FolderTrustAgent,
  text: string,
): { directory: string } | null {
  if (agent === "codex") return parseCodexFolderTrust(text);
  if (agent === "pi") return parsePiProjectTrust(text);
  if (agent === "claude") {
    // 答えるのは、開いたときのまま「No, exit」にカーソルがある確認だけ。
    const parsed = readClaudeFolderTrust(text);
    return parsed === null || parsed.trustFocused ? null : { directory: parsed.directory };
  }
  return parseAgyFolderTrust(text);
}

const CODEX_HINTS =
  /Folder access|Trust this folder\?|Trust and continue|enter continue · esc (?:quit|back|cancel)/;
const PI_TITLE_HINT = /Trust project folder\?/;
const PI_OPTION_HINT =
  /Trust parent folder \(|Trust \(this session only\)|Do not trust \(this session only\)/;
const AGY_OPTION_HINT = /> Yes, I trust this folder|No, exit|↑\/↓ Navigate · enter Confirm/;
// `↑↓ navigate` は Pi の選択ダイアログ全般に付く。会話を持つペインでこれだけで確認と
// みなすと、出力に含まれた通常のペインまで入力欄を閉じてしまう。信頼確認はセッションが
// 始まる前（会話が無いとき）にだけ出るので、起動時だけは汎用のフッターも手掛かりにする。
const PI_DIALOG_HINT = /↑↓ navigate/;
const CLAUDE_HINTS =
  /Accessing workspace:|Quick safety check: Is this a project|Yes, I trust this folder|Enter to confirm · Esc to cancel|enter to confirm · esc to cancel/;

function looksLikeFolderTrust(agent: FolderTrustAgent, text: string, chat: boolean): boolean {
  if (agent === "codex") return CODEX_HINTS.test(text);
  if (agent === "claude") return CLAUDE_HINTS.test(text);
  if (agent === "agy") {
    // agy の信頼確認はセッション開始前だけ。会話中の同じ文言で入力欄を閉じない。
    return !chat && (oneLine(text).includes(AGY_TITLE) || AGY_OPTION_HINT.test(text));
  }
  if (PI_TITLE_HINT.test(text) && PI_OPTION_HINT.test(text)) return true;
  return !chat && PI_DIALOG_HINT.test(text);
}

type Observation = { id: string; agent: FolderTrustAgent; directory: string; submitted: boolean };

export type FolderTrust = ReturnType<typeof createFolderTrust>;

export function createFolderTrust(
  panes: Pick<PaneClient, "read" | "sendKeys" | "confirmFolderTrust">,
  options: { now?: () => number; pollIntervalMs?: number; focusTimeoutMs?: number } = {},
) {
  const now = options.now ?? Date.now;
  const pollIntervalMs = options.pollIntervalMs ?? FOCUS_POLL_INTERVAL_MS;
  const focusTimeoutMs = options.focusTimeoutMs ?? FOCUS_TIMEOUT_MS;
  const observations = new Map<string, Observation>();
  const pending = new Map<string, Promise<void>>();

  const serialize = <T>(paneId: string, action: () => Promise<T>): Promise<T> => {
    const result = (pending.get(paneId) ?? Promise.resolve()).then(action);
    const settled = result.then(
      () => {},
      () => {},
    );
    pending.set(paneId, settled);
    void settled.then(() => {
      if (pending.get(paneId) === settled) pending.delete(paneId);
    });
    return result;
  };

  const inspect = async (
    pane: PaneState,
    screen: DetectionScreen,
  ): Promise<PaneInteraction | null> => {
    // Claude の信頼確認は会話が始まる前にだけ出る。会話中に読むと、空の画面で会話が
    // 端末表示に落ちる。
    if (!supportsFolderTrust(pane.agent) || (pane.agent === "claude" && pane.chat)) {
      observations.delete(pane.id);
      return null;
    }
    // recent は過去の確認を含み、visible は端末側のスクロール位置に従う。承認判定は
    // スクリーン検出用のバッファだけで行い、全文が読めなければ端末へ逃がす。
    const read = await screen();
    // 空画面は再描画の途中でも返る。解除とみなすと同じ確認への再送が可能になる。
    if (read.text.trim() === "") return { kind: "terminal" };
    const parsed = read.truncated ? null : parseFolderTrust(pane.agent, read.text);
    if (parsed === null) {
      if (read.truncated || looksLikeFolderTrust(pane.agent, read.text, pane.chat))
        return { kind: "terminal" };
      observations.delete(pane.id);
      return null;
    }
    let observation = observations.get(pane.id);
    if (observation?.agent !== pane.agent || observation.directory !== parsed.directory) {
      observation = {
        id: randomUUID(),
        agent: pane.agent,
        directory: parsed.directory,
        submitted: false,
      };
      observations.set(pane.id, observation);
    }
    return {
      kind: "folder-trust",
      id: observation!.id,
      agent: pane.agent,
      directory: parsed.directory,
      submitted: observation!.submitted,
    };
  };

  const readWithin = async (paneId: string, ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(resolve, ms, null);
    });
    try {
      return await Promise.race([
        panes.read({ paneId, source: "detection" }).catch(() => null),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  const waitForTrustFocus = async (paneId: string, directory: string): Promise<boolean> => {
    const deadline = now() + focusTimeoutMs;
    for (;;) {
      const remaining = deadline - now();
      if (remaining <= 0) return false;
      const read = await readWithin(paneId, remaining);
      // タイマーは遅れて発火し得るので、競争に勝った読み取りでも期限を過ぎていれば使わない。
      if (now() >= deadline) return false;
      const parsed = read === null || read.truncated ? null : readClaudeFolderTrust(read.text);
      if (parsed?.trustFocused) return parsed.directory === directory;
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  };

  return {
    retain(paneIds: readonly string[]) {
      const live = new Set(paneIds);
      for (const id of observations.keys()) {
        if (!live.has(id)) observations.delete(id);
      }
    },
    inspect: (pane: PaneState, screen = detectionScreen(panes, pane.id)) => {
      // 先行する回答の後ろで待つなら、渡された画面は回答より前に読んだもの。その画面で
      // 記録を消すと、まだ出ている確認に新しい id が付き、もう一度答えられてしまう。
      const behind = pending.has(pane.id);
      return serialize(pane.id, () =>
        inspect(pane, behind ? detectionScreen(panes, pane.id) : screen),
      );
    },
    // 回答は自分で画面を読む。別の時点の画面を使うと、閉じたダイアログへ Enter を送る。
    accept: (pane: PaneState, id: string) =>
      serialize(pane.id, async () => {
        const interaction = await inspect(pane, detectionScreen(panes, pane.id));
        if (
          interaction?.kind !== "folder-trust" ||
          interaction.id !== id ||
          interaction.submitted
        ) {
          return "changed" as const;
        }
        // 送信失敗でも、入力が届いたかは分からない。二度目の Enter は別の画面へ入り得るので
        // 同じ確認への自動再送・再クリックは許可せず、端末側での確認に委ねる。
        observations.get(pane.id)!.submitted = true;
        if (interaction.agent === "claude") {
          // Claude は既定が「No, exit」で、Enter だけでは終了になる。↓ で移したカーソルを
          // 画面で確かめられなければ、Enter は送らない。
          await panes.sendKeys({ paneId: pane.id, keys: ["down"] });
          if (!(await waitForTrustFocus(pane.id, interaction.directory))) {
            return "unconfirmed" as const;
          }
        }
        await panes.confirmFolderTrust({ paneId: pane.id });
        return "done" as const;
      }),
  };
}
