import { randomUUID } from "node:crypto";
import { type PermissionAgent, supportsPermission } from "../shared/agents";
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
// 折り返されるので、固定の語だけを行頭で照合する。
const TITLE = "Run this command?";
const APPROVE = "> 1. Yes, run command";
const APPROVE_PLAIN = "1. Yes, run command";
const DENY = "4. No, cancel";
const REQUEST = "Requesting permission for:";
const FOOTER = /^↑\/↓ Navigate\b/;
const CANCEL = /^esc to cancel\b/;
// フッターと status line の後に出る行の上限。これを超えて出力が続くなら、承諾済みの画面が
// 残っているだけか、別のプロンプトを読んでいる。
const MAX_LINES_BELOW_STATUS = 2;

// Codex の承認（permission prompt）の画面（docs/adr/codex-integration.md）。2 番の
// 「今後は確認しない」はコマンドのパスが入って折り返されるので、行頭と末尾の形だけを読む。
const CODEX_TITLE = "Would you like to run the following command?";
const CODEX_APPROVE = "› 1. Yes, proceed (y)";
const CODEX_APPROVE_PLAIN = "1. Yes, proceed (y)";
const CODEX_ALWAYS_HEAD = "2. Yes, and don't ask again for commands that start with";
const CODEX_ALWAYS_END = "` (p)";
const CODEX_DENY = "3. No, and tell Codex what to do differently (esc)";
const CODEX_FOOTER = "Press enter to confirm or esc to cancel";
const CODEX_REASON = "Reason: ";

// 承認を送ってから画面が変わるまでの読み間隔と、待つ上限。コマンドの実行が始まれば
// ダイアログは消えるが、描き直しの途中で読むことがあるので少しだけ待つ。
const POLL_INTERVAL_MS = 100;
const SETTLE_TIMEOUT_MS = 3_000;

export type PermissionAnswerResult = "done" | "changed" | "send_failed" | "unconfirmed";

export type PermissionPrompt = {
  // 承認対象のコマンド。表示用。
  command: string;
  // Codex の画面が出す理由。agy の画面からは読まない。表示用。
  reason: string | null;
  // ダイアログの同じ描画かを比べるための行。折り返しやカーソルを含む。表示用ではない。
  key: string;
};

// 端末に出ている承認のダイアログを読む。`> 1. Yes, run command` にカーソルがあるときだけ
// 承認として読む（Enter が選ぶのはカーソルのある項目で、2 番以降では別の意味になる）。
export function parseAgyPermissionPrompt(text: string): PermissionPrompt | null {
  const raw = text.split(/\r?\n/);
  const entries = raw
    .map((line) => line.trim())
    .map((line, index) => ({ line, index }))
    .filter((entry) => entry.line !== "");
  const lines = entries.map((entry) => entry.line);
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
  // 同じ描画かは、trim する前の行で比べる。コマンド本文の行頭の空白や空行を落とすと、
  // 意味の違うコマンドが同じ key になってしまう。
  const key = raw.slice(entries[request]!.index, entries[status]!.index + 1).join("\n");
  return { command, reason: null, key };
}

// Codex の承認のダイアログを読む。フッターから末尾へ遡って選択肢とコマンドを読み、
// コマンド本文に同じ文言が入っていても選択肢とみなさない。1 番以外の位置では読まない。
export function parseCodexPermissionPrompt(text: string): PermissionPrompt | null {
  const raw = text.split(/\r?\n/);
  const entries = raw
    .map((line) => line.trim())
    .map((line, index) => ({ line, index }))
    .filter((entry) => entry.line !== "");
  const lines = entries.map((entry) => entry.line);

  // フッターの下に出力が続くなら、回答済みのダイアログが会話に残っているだけ。
  const footer = lines.lastIndexOf(CODEX_FOOTER);
  if (footer === -1 || footer !== lines.length - 1) return null;
  const deny = footer - 1;
  if (lines[deny] !== CODEX_DENY) return null;

  // 実メニューの 1 番は 2 番の選択肢の直前にある。コマンド本文に同じ行があっても、
  // 後ろから探した最後の候補だけを読む。カーソルが 2 番以降ならここで弾かれる。
  const approve = lines.findLastIndex(
    (line, index) => index < deny && (line === CODEX_APPROVE || line === CODEX_APPROVE_PLAIN),
  );
  if (approve === -1 || lines[approve] !== CODEX_APPROVE) return null;

  // 2 番はコマンドのパスで折り返され得る。選択肢の並びと末尾の形だけを確かめる。
  const always = lines.slice(approve + 1, deny).join(" ");
  if (!always.startsWith("2. ") || !always.includes(CODEX_ALWAYS_HEAD)) return null;
  if (!always.endsWith(CODEX_ALWAYS_END)) return null;

  const title = lines.lastIndexOf(CODEX_TITLE, approve - 1);
  if (title === -1) return null;
  const dollar = lines.findLastIndex(
    (line, index) => index > title && index < approve && line.startsWith("$ "),
  );
  if (dollar <= title) return null;
  const command = flatText(
    [lines[dollar]!.slice(2), ...lines.slice(dollar + 1, approve)].join(" "),
  );
  if (command === "") return null;

  const reasonLine = lines.findIndex(
    (line, index) => index > title && index < dollar && line.startsWith(CODEX_REASON),
  );
  const reason =
    reasonLine === -1
      ? null
      : flatText(
          [
            lines[reasonLine]!.slice(CODEX_REASON.length),
            ...lines.slice(reasonLine + 1, dollar),
          ].join(" "),
        ) || null;
  const key = raw.slice(entries[title]!.index, entries[footer]!.index + 1).join("\n");
  return { command, reason, key };
}

// 端末幅で折り返すと、コマンドの途中に空白が入る。空白を全部落とすと、折り返し位置が
// 変わっても同じコマンドとして比べられる（ダイアログが閉じたかの待ちにだけ使う）。
function withoutBreaks(text: string): string {
  return text.replace(/\s+/g, "");
}

type Observation = {
  id: string;
  agent: PermissionAgent;
  command: string;
  reason: string | null;
  key: string;
  submitted: boolean;
};

// カーソル記号は選択中の印。選択肢の存在と末尾の判定では、位置に関係なく同じ選択肢として
// 読む。回答してよいのが選択中の 1 番だけかは parse が決める。
function optionText(line: string): string {
  return line.replace(/^(?:›|>)\s*/, "");
}

// 承認のダイアログが出ているのに答えられない画面と、ダイアログが消えた画面を区別する。
// 画面の下端にメニューが残っているものだけを対象にし、回答済みの古いメニューは含めない。
// メニューの末尾は、選択肢の行のうち最後のもの。コマンド本文に同じ行があっても、実メニュー
// の選択肢の方が後ろにあるので、本文の行は使わない。
function looksLikePermission(agent: PermissionAgent, text: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const options = lines.map(optionText);
  if (agent === "agy") {
    const title = lines.lastIndexOf(TITLE);
    if (title === -1) return false;
    const tail = options.findLastIndex(
      (line, index) =>
        index > title &&
        (line === APPROVE_PLAIN ||
          line === DENY ||
          line.startsWith("2. ") ||
          line.startsWith("3. ")),
    );
    if (tail === -1) return false;
    const status = lines.findIndex((line, index) => index > tail && CANCEL.test(line));
    if (status !== -1) return lines.length - status - 1 <= MAX_LINES_BELOW_STATUS;
    // status line が欠けた部分描画。選択肢かフッターが画面の末尾にある。
    const last = lines.at(-1) ?? "";
    return tail === lines.length - 1 || FOOTER.test(last) || CANCEL.test(last);
  }
  const title = lines.lastIndexOf(CODEX_TITLE);
  if (title === -1) return false;
  const tail = options.findLastIndex(
    (line, index) =>
      index > title &&
      (line === CODEX_APPROVE_PLAIN ||
        line === CODEX_DENY ||
        line.startsWith("2. Yes, and don't ask again") ||
        line.endsWith(CODEX_ALWAYS_END)),
  );
  if (tail === -1) return false;
  // コマンド本文にあるフッターを、実メニューのフッターと誤認しない。実メニューの選択肢より
  // 後ろのフッターだけを見る。
  const footer = lines.findIndex((line, index) => index > tail && line === CODEX_FOOTER);
  if (footer !== -1) return footer === lines.length - 1;
  // フッターが欠けた部分描画。実メニューの選択肢が画面の末尾にある。
  return tail === lines.length - 1;
}

function parsePermission(agent: PermissionAgent, text: string): PermissionPrompt | null {
  return agent === "agy" ? parseAgyPermissionPrompt(text) : parseCodexPermissionPrompt(text);
}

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
    if (!supportsPermission(pane.agent)) {
      observations.delete(pane.id);
      return null;
    }
    const read = await screen();
    // 読み切れない画面は、ダイアログが無いとは言えない。信頼確認と同じく端末へ倒し、
    // 送信も止める（記録は残す。消すと次の読み取りで新しい id と submitted: false が振られる）。
    if (read.truncated) return { kind: "terminal" };
    const parsed = parsePermission(pane.agent, read.text);
    if (parsed === null) {
      // ダイアログらしい画面が読めないときは、消えたとみなさない。記録を残して端末へ倒し、
      // 同じ id で答え直せないようにする（カーソル移動や部分描画で起きる）。
      if (read.text.trim() !== "") {
        if (looksLikePermission(pane.agent, read.text)) return { kind: "terminal" };
        observations.delete(pane.id);
      }
      return null;
    }
    let observation = observations.get(pane.id);
    if (observation === undefined || observation.agent !== pane.agent) {
      observation = {
        id: randomUUID(),
        agent: pane.agent,
        command: parsed.command,
        reason: parsed.reason,
        key: parsed.key,
        submitted: false,
      };
      observations.set(pane.id, observation);
    } else if (observation.key === parsed.key) {
      // 同じ描画が続いている限り id と submitted は保つ。表示に使う値だけを更新する。
      observation.command = parsed.command;
      observation.reason = parsed.reason;
    } else if (withoutBreaks(observation.command) === withoutBreaks(parsed.command)) {
      // 折り返しか、空白だけが違う別のコマンドかを区別できない。古い id では答えさせず、
      // 端末で確かめてもらう。記録は残し、元の描画に戻れば同じ id と submitted を使う。
      return { kind: "terminal" };
    } else {
      // 別のコマンドの承認に変わった。古い id では答えさせない。
      observation = {
        id: randomUUID(),
        agent: pane.agent,
        command: parsed.command,
        reason: parsed.reason,
        key: parsed.key,
        submitted: false,
      };
      observations.set(pane.id, observation);
    }
    return {
      kind: "permission",
      id: observation!.id,
      agent: observation!.agent,
      command: observation!.command,
      reason: observation!.reason,
      submitted: observation!.submitted,
    };
  };

  // ダイアログが画面から消えるまで待つ。消えなければ、キーが届いたか確かめられない。
  // 読み切れない画面は「閉じた」とみなさない（確かめられないままなら unconfirmed）。
  const waitUntilClosed = async (
    paneId: string,
    agent: PermissionAgent,
    command: string,
  ): Promise<boolean> => {
    const answered = withoutBreaks(command);
    const deadline = now() + settleTimeoutMs;
    for (;;) {
      try {
        const read = await panes.read({ paneId, source: "detection" });
        // 空の画面は再描画の途中で、ダイアログが消えたとは限らない。inspect と同じ扱いにする。
        if (!read.truncated && read.text.trim() !== "") {
          const parsed = parsePermission(agent, read.text);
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
    // どちらの画面もカーソルは 1 番（1 回だけの承認）にあるので、Enter が承認、Esc が
    // 取り消しになる。「常に許可」「今後は確認しない」と settings への保存は送らない。
    // 押したあとが分からなくなったら再送しない。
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
        return (await waitUntilClosed(pane.id, interaction.agent, interaction.command))
          ? "done"
          : "unconfirmed";
      }),
  };
}

export type PermissionPrompts = ReturnType<typeof createPermissionPrompts>;
