import { randomUUID } from "node:crypto";
import type {
  PaneInteraction,
  PermissionDecision,
  PermissionInteraction,
} from "../shared/confirmation";
import { flatText } from "../shared/flat-text";
import { type DetectionScreen, detectionScreen } from "./detection-screen";
import type { PaneClient } from "./herdr/panes";
import type { PaneState } from "./herdr/state";

// agy の承認（permission prompt）の画面（docs/adr/antigravity-integration.md）。端末幅で
// 折り返されるので、行頭の語だけを読む。理由やコマンドの文言は照合しない。
const TITLE = "Run this command?";
const APPROVE = "> 1. Yes, run command";
const DENY = "4. No, cancel";
const REQUEST = "Requesting permission for:";
const FOOTER = /^↑\/↓ Navigate\b/;
const CANCEL = /^esc to cancel\b/;
// フッターと status line の後に出る行の上限。これを超えて出力が続くなら、承諾済みの画面が
// 残っているだけか、別のプロンプトを読んでいる。
const MAX_LINES_BELOW_STATUS = 2;

// 承認を送ってから画面が変わるまでの読み間隔と、待つ上限。コマンドの実行が始まれば
// ダイアログは消えるが、描き直しの途中で読むことがあるので少しだけ待つ。
const POLL_INTERVAL_MS = 100;
const SETTLE_TIMEOUT_MS = 3_000;

export type PermissionAnswerResult = "done" | "changed" | "send_failed" | "unconfirmed";

export type AgyPermissionPrompt = {
  // 承認対象のコマンド。表示用。
  command: string;
};

// 端末に出ている承認のダイアログを読む。`> 1. Yes, run command` にカーソルがあるときだけ
// 承認として読む（Enter が選ぶのはカーソルのある項目で、2 番以降では別の意味になる）。
export function parseAgyPermissionPrompt(text: string): AgyPermissionPrompt | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const title = lines.lastIndexOf(TITLE);
  if (title === -1) return null;
  if (lines[title + 1] !== APPROVE) return null;

  const deny = lines.findIndex((line, index) => index > title && line === DENY);
  if (deny === -1) return null;
  // 2 番（この会話では常に許可）と 3 番（settings へ保存）は、コマンドのパスが入って
  // 折り返される。行頭だけを確かめ、位置は固定しない。
  if (!lines.slice(title + 1, deny).some((line) => line.startsWith("2. "))) return null;
  if (!lines.slice(title + 1, deny).some((line) => line.startsWith("3. "))) return null;

  const footer = lines.findIndex((line, index) => index > deny && FOOTER.test(line));
  if (footer === -1) return null;
  const status = lines.findIndex((line, index) => index > footer && CANCEL.test(line));
  if (status === -1) return null;
  if (lines.length - status - 1 > MAX_LINES_BELOW_STATUS) return null;

  const request = lines.findLastIndex((line, index) => index < title && line === REQUEST);
  if (request === -1) return null;
  const command = flatText(lines.slice(request + 1, title).join(" "));
  if (command === "") return null;
  return { command };
}

// 端末幅で折り返すと、コマンドの途中に空白が入る。空白を全部落とすと、折り返し位置が
// 変わっても同じコマンドとして比べられる。
function withoutBreaks(text: string): string {
  return text.replace(/\s+/g, "");
}

type Observation = { id: string; command: string; submitted: boolean };

export function createPermissionPrompts(
  panes: Pick<PaneClient, "read" | "sendKeys">,
  options: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollIntervalMs?: number;
    settleTimeoutMs?: number;
  } = {},
) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const settleTimeoutMs = options.settleTimeoutMs ?? SETTLE_TIMEOUT_MS;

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

  // 画面に承認のダイアログが出ているときだけ、承認待ちとして返す。読めない・読め切れない
  // ときは返さない。入力欄は Herdr の `blocked` が閉じるので、ここで端末へ倒す必要はない。
  const inspect = async (
    pane: PaneState,
    screen: DetectionScreen,
  ): Promise<PermissionInteraction | PaneInteraction | null> => {
    if (pane.agent !== "agy") {
      observations.delete(pane.id);
      return null;
    }
    const read = await screen();
    // 読み切れない画面は、ダイアログが無いとは言えない。信頼確認と同じく端末へ倒し、
    // 送信も止める（記録は残す。消すと次の読み取りで新しい id と submitted: false が振られる）。
    if (read.truncated) return { kind: "terminal" };
    const parsed = parseAgyPermissionPrompt(read.text);
    if (parsed === null) {
      // 空の画面は再描画の途中。はっきり別の画面に変わったときだけ記録を捨てる。
      if (read.text.trim() !== "") observations.delete(pane.id);
      return null;
    }
    let observation = observations.get(pane.id);
    if (observation === undefined) {
      observation = { id: randomUUID(), command: parsed.command, submitted: false };
      observations.set(pane.id, observation);
    } else if (withoutBreaks(observation.command) === withoutBreaks(parsed.command)) {
      // 折り返し位置で文字列は変わる。同じダイアログが続いている限り id と submitted は
      // 保ち、表示に使うコマンドだけを更新する。
      observation.command = parsed.command;
    } else {
      // 別のコマンドの承認に変わった。古い id では答えさせない。
      observation = { id: randomUUID(), command: parsed.command, submitted: false };
      observations.set(pane.id, observation);
    }
    return {
      kind: "permission",
      id: observation!.id,
      agent: "agy",
      command: observation!.command,
      submitted: observation!.submitted,
    };
  };

  // ダイアログが画面から消えるまで待つ。消えなければ、キーが届いたか確かめられない。
  // 読み切れない画面は「閉じた」とみなさない（確かめられないままなら unconfirmed）。
  const waitUntilClosed = async (paneId: string, command: string): Promise<boolean> => {
    const answered = withoutBreaks(command);
    const deadline = now() + settleTimeoutMs;
    for (;;) {
      try {
        const read = await panes.read({ paneId, source: "detection" });
        // 空の画面は再描画の途中で、ダイアログが消えたとは限らない。inspect と同じ扱いにする。
        if (!read.truncated && read.text.trim() !== "") {
          const parsed = parseAgyPermissionPrompt(read.text);
          // ダイアログが消えたか、別の承認に変わった（答えた方のダイアログは閉じている）。
          if (parsed === null || withoutBreaks(parsed.command) !== answered) return true;
        }
      } catch {
        // 読めないままなら、確かめられなかったことにする。
      }
      if (now() >= deadline) return false;
      await sleep(pollIntervalMs);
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
      // 記録を消すと、まだ出ている承認に新しい id が付き、もう一度答えられてしまう。
      const behind = pending.has(pane.id);
      return serialize(pane.id, () =>
        inspect(pane, behind ? detectionScreen(panes, pane.id) : screen),
      );
    },
    // カーソルは必ず 1 番（Yes, run command）にあるので、Enter が承認、Esc が取り消しになる。
    // 2 番・3 番の「常に許可」は送らない。押したあとが分からなくなったら再送しない。
    answer: (pane: PaneState, id: string, decision: PermissionDecision) =>
      serialize(pane.id, async (): Promise<PermissionAnswerResult> => {
        // 回答は自分で画面を読む。別の時点の画面を使うと、閉じたダイアログへキーを送る。
        const interaction = await inspect(pane, detectionScreen(panes, pane.id));
        if (interaction?.kind !== "permission" || interaction.id !== id || interaction.submitted) {
          return "changed";
        }
        observations.get(pane.id)!.submitted = true;
        try {
          await panes.sendKeys({
            paneId: pane.id,
            keys: [decision === "approve" ? "enter" : "esc"],
          });
        } catch {
          return "send_failed";
        }
        return (await waitUntilClosed(pane.id, interaction.command)) ? "done" : "unconfirmed";
      }),
  };
}

export type PermissionPrompts = ReturnType<typeof createPermissionPrompts>;
