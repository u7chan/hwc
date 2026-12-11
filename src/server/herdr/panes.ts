import { asRecord } from "../../shared/json";
import { IDLE_PANE_PROCESS, type PaneProcess } from "../../shared/panes";
import { listeningPorts } from "../ports";
import type { AgentKind } from "../../shared/agents";
import {
  type AgentStatus,
  type HerdrAgentSession,
  type PaneRead,
  parsePaneAgent,
  parsePaneDirectory,
  parsePaneRead,
  parseTabCreated,
} from "./contract";
import { HerdrError, REQUEST_TIMEOUT_MS, request } from "./socket";

export const READ_SOURCES = ["visible", "recent", "recent_unwrapped", "detection"] as const;
export type ReadSource = (typeof READ_SOURCES)[number];

// ペインへの入力を丸ごとソケットへ流す前に止める。手元の長文プロンプトには十分な大きさ。
export const MAX_TEXT_BYTES = 16_384;

export const TEXT_TOO_LONG = `text must be at most ${MAX_TEXT_BYTES} bytes`;
export const TEXT_WITH_ATTACHMENTS_TOO_LONG = `text and the attached files note must be at most ${MAX_TEXT_BYTES} bytes`;

// 分割直後のペインは、シェルの準備ができるまで agent.start が agent_pane_busy を返す。
const AGENT_PANE_WAIT_MS = 5_000;
const AGENT_PANE_RETRY_MS = 150;
// OpenCode の TUI がスラッシュコマンドの候補メニューを描いてから、確定の Enter を
// 受け付けるまで。2 回の Enter を同じリクエストで送ると、2 回目がメニューの描画前に
// 処理されてコマンドが実行されない（opencode 2.4.2 で確認）。
const OPENCODE_COMMAND_SETTLE_MS = 200;

export type PaneOutput = PaneRead;

export type SendKeysOptions = { paneId: string; keys: string[] };

export type ReadOptions = { paneId: string; source: ReadSource; lines?: number };

export type SendOptions = { paneId: string; text: string; submit: boolean };

export type SendCommandOptions = { paneId: string; text: string };

export type FocusOptions = { paneId: string };

export type StopOptions = { paneId: string; agent?: AgentKind | null };

export type ClearOptions = { paneId: string };

export type CloseOptions = { paneId: string };

export type CreateTabOptions = { workspaceId: string };

export type AgentStartOptions = {
  paneId: string;
  kind: AgentKind;
  name: string;
  args?: string[];
  timeoutMs?: number;
  // 分割直後はシェルが起動を受け付けるまで agent_pane_busy が返るので待つ。既存のシェルへ
  // 起動するときは、同じ code が「コマンドが動いている」を意味するので待たない。
  waitForShell?: boolean;
};

// label が null なら名前を外し、Herdr の既定の表示名に戻す。
export type RenameOptions = { paneId: string; label: string | null };

// Herdr のエージェント名は小文字英数字・-・_ の 1〜32 文字。ペイン名は日本語や空白を
// 許すので、エージェント名はペイン id から別に作る。表示名は pane.rename の label に置く。
export function agentNameForPane(paneId: string): string {
  const base = `hwc-${paneId}`.toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return base.slice(0, 32);
}

// 同じペインで起動し直すと、前回のエージェント名が Herdr 側に残っていないか分からない。
// 名前は Herdr の照会用で hwc はペイン id しか使わないため、起動のたびに変えてよい。
export function restartAgentName(paneId: string, now: number = Date.now()): string {
  return `${restartStem(paneId)}${now.toString(36).slice(-RESTART_SUFFIX_LENGTH).padStart(RESTART_SUFFIX_LENGTH, "0")}`;
}

// 接尾辞と区切りの分だけ、32 文字から詰める。
const RESTART_SUFFIX_LENGTH = 4;
const restartStem = (paneId: string): string =>
  `${agentNameForPane(paneId).slice(0, 32 - 1 - RESTART_SUFFIX_LENGTH)}-`;

// そのペインに hwc が agent.start で付けた名前か。接頭辞だけで見ると、同じ接頭辞の別の道具の
// 名前（`hwc-w1-p3-review` など）まで拾うので、restartAgentName の接尾辞の形まで照合する。
export function isAgentNameForPane(paneId: string, name: string | null | undefined): boolean {
  if (name === null || name === undefined) return false;
  if (name === agentNameForPane(paneId)) return true;
  const stem = restartStem(paneId);
  return (
    name.length === stem.length + RESTART_SUFFIX_LENGTH &&
    name.startsWith(stem) &&
    /^[0-9a-z]+$/.test(name.slice(stem.length))
  );
}

export type PaneClient = {
  read: (options: ReadOptions) => Promise<PaneOutput>;
  send: (options: SendOptions) => Promise<void>;
  sendCommand: (options: SendCommandOptions) => Promise<void>;
  // キーだけを送る。文字は送らない。キー名は Herdr のもの（`esc`、`enter`、`C-c`）。
  sendKeys: (options: SendKeysOptions) => Promise<void>;
  focus: (options: FocusOptions) => Promise<void>;
  stop: (options: StopOptions) => Promise<void>;
  interrupt: (options: StopOptions) => Promise<void>;
  process: (options: StopOptions) => Promise<PaneProcess>;
  clear: (options: ClearOptions) => Promise<void>;
  confirmFolderTrust: (options: { paneId: string }) => Promise<void>;
  close: (options: CloseOptions) => Promise<void>;
  exit: (options: CloseOptions) => Promise<void>;
  directory: (options: { paneId: string }) => Promise<string>;
  // Herdr の今の状態と宛先のセッション。BFF の状態は git の読み取りで公開が遅れるので、
  // 送る直前の見直しには、こちらを使う。
  agentState: (options: {
    paneId: string;
  }) => Promise<{ status: AgentStatus; session: HerdrAgentSession | null }>;
  createTab: (options: CreateTabOptions) => Promise<{ paneId: string }>;
  startAgent: (options: AgentStartOptions) => Promise<void>;
  rename: (options: RenameOptions) => Promise<void>;
  // agent.prompt で送る。シェルや要対応の画面には Herdr が拒否を返す（send と違う）。
  // expectName は起動した相手の名前。budgetMs は受け付けるまで待つ時間の上限。
  prompt: (options: {
    paneId: string;
    text: string;
    expectName: string;
    budgetMs?: number;
  }) => Promise<void>;
  // 待たずに 1 回だけ送る。相手を名前でなくペイン ID で指定するので、prompt と違い、照会と送信の
  // 間の入れ替わりは防げない。作業中の相手にも送る。
  promptNow: (options: { paneId: string; text: string }) => Promise<void>;
};

// 上限は注記を組み立てた後の本文で測る。文字数ではなくバイト数。
export function exceedsTextLimit(text: string): boolean {
  return new TextEncoder().encode(text).length > MAX_TEXT_BYTES;
}

export function isPaneNotFound(error: unknown): boolean {
  return error instanceof HerdrError && error.code === "pane_not_found";
}

export function isInvalidRequest(error: unknown): boolean {
  return (
    error instanceof HerdrError &&
    (error.code === "invalid_params" || error.code === "invalid_request")
  );
}

// 初回の trust / login 待ちで Herdr が返す。エージェント自体は起動している。
export function isAgentNotReady(error: unknown): error is HerdrError {
  return error instanceof HerdrError && error.code === "agent_not_ready";
}

// 起動待ちの間に、ペインのエージェントが別の相手に変わった。送る前の話なので、送り直しても
// 同じ本文は届かない。
export function isAgentChanged(error: unknown): error is HerdrError {
  return error instanceof HerdrError && error.code === "agent_changed";
}

// ペインのシェルが起動を受け付けられない。分割直後（準備待ち）と、前景のコマンドが
// 動いている場合の両方で返る。
export function isAgentPaneBusy(error: unknown): boolean {
  return error instanceof HerdrError && error.code === "agent_pane_busy";
}

type Caller = <T>(
  method: string,
  params?: unknown,
  options?: { path?: string; timeoutMs?: number },
) => Promise<T>;

// Herdr の managed launch は、状態変化か agent.get の照会でしか完了判定が進まない。起動後に問い合わせないと、
// idle のまま画面が動かないペインでは launch が pending に残り、数分後でも agent.prompt が
// agent_not_ready で拒否され続ける（Herdr CLI も agent.get を繰り返して待つ）。照会の失敗では止めない。
// 追加の照会で終了の期限を削らないよう、この 1 回だけ短く切る。
const LAUNCH_RECONCILE_TIMEOUT_MS = 2_000;

// 起動したエージェントが入力を受け付けるまで待つ期限。Herdr の agent.start の期限（30 秒）と
// client の起動の期限（65 秒）の内側に収める。
const AGENT_READY_WAIT_MS = 15_000;
const AGENT_READY_RETRY_MS = 150;

// 照会の結果。missing は Herdr がエージェント不在を明言した場合だけで、照会できなかった
// （期限切れ・一時切断）は unknown として区別する。
type AgentLookup =
  | { state: "found"; name: string | null; blocked: boolean }
  | { state: "missing" }
  | { state: "unknown" };

// agent.get の agent。名前は、待つ間にペインの相手が入れ替わっていないかを見るのに使う。
function agentOf(value: unknown): { name: string | null; status: string | null } | null {
  if (typeof value !== "object" || value === null) return null;
  const result = value as Record<string, unknown>;
  if (result.type !== "agent_info") return null;
  const agent = result.agent as Record<string, unknown> | undefined;
  return {
    name: typeof agent?.name === "string" ? agent.name : null,
    status: typeof agent?.agent_status === "string" ? agent.agent_status : null,
  };
}

async function reconcileAgentLaunch(call: Caller, paneId: string, path?: string) {
  // 起動の判定を進めるだけで、結果は使わない。照会できなくても止めない。
  await readAgent(call, paneId, path);
}

async function readAgent(
  call: Caller,
  paneId: string,
  path?: string,
  timeoutMs: number = LAUNCH_RECONCILE_TIMEOUT_MS,
): Promise<AgentLookup> {
  try {
    const value = await call<unknown>("agent.get", { target: paneId }, { path, timeoutMs });
    const agent = agentOf(value);
    // 読めない応答は、不在ではなく照会できなかったものとして扱う。
    if (agent === null) return { state: "unknown" };
    return { state: "found", name: agent.name, blocked: agent.status === "blocked" };
  } catch (error) {
    // 不在を Herdr が明言した場合だけ、待たずに諦める。期限切れや切断は照会できなかった
    // だけなので、エージェントが起動中で照会が重いこともあり、待ちを続ける。
    if (
      error instanceof HerdrError &&
      (error.code === "agent_not_found" || error.code === "pane_not_found")
    ) {
      return { state: "missing" };
    }
    return { state: "unknown" };
  }
}

// タブ名に出すので、長いコマンド行はここで切る。表示側の幅は CSS の省略に任せる。
const MAX_COMMAND_CHARS = 200;

// 前景プロセス群のうち最も深い（最後の）コマンド行を表示に使う。`bun run dev` の下に
// `bun --watch src/server.ts` がいる場合、利用者が知りたいのは後者。待ち受けポートは
// ここで見つけた pid から引く。
export type ProcessInfo = { process: PaneProcess; pids: number[] };

export function parseProcessInfo(value: unknown, paneId: string): ProcessInfo {
  const idle: ProcessInfo = { process: IDLE_PANE_PROCESS, pids: [] };
  const result = asRecord(value);
  if (result === null || result.type !== "pane_process_info") return idle;
  const info = asRecord(result.process_info);
  if (info === null || info.pane_id !== paneId) return idle;

  const shell = info.shell_pid;
  const foreground = info.foreground_process_group_id;
  if (typeof shell !== "number" || typeof foreground !== "number" || shell === foreground) {
    return idle;
  }

  const processes = Array.isArray(info.foreground_processes) ? info.foreground_processes : [];
  const pids = processes
    .map((entry) => asRecord(entry)?.pid)
    .filter((pid): pid is number => typeof pid === "number" && Number.isInteger(pid) && pid > 0);

  for (let index = processes.length - 1; index >= 0; index -= 1) {
    const cmdline = asRecord(processes[index])?.cmdline;
    if (typeof cmdline === "string" && cmdline.trim() !== "") {
      return {
        process: { running: true, command: cmdline.trim().slice(0, MAX_COMMAND_CHARS), ports: [] },
        pids,
      };
    }
  }
  return { process: { running: true, command: null, ports: [] }, pids };
}

function hasParentShell(value: unknown, paneId: string): boolean {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  if (result.type !== "pane_process_info") return false;
  if (typeof result.process_info !== "object" || result.process_info === null) return false;
  const info = result.process_info as Record<string, unknown>;
  const shell = info.shell_pid;
  const foreground = info.foreground_process_group_id;
  return (
    info.pane_id === paneId &&
    typeof shell === "number" &&
    Number.isInteger(shell) &&
    shell > 0 &&
    typeof foreground === "number" &&
    Number.isInteger(foreground) &&
    foreground > 0 &&
    shell !== foreground
  );
}

export function createPaneClient(
  options: {
    path?: string;
    call?: Caller;
    // 起動待ちの期限と経過時間。テストが仮想時計で期限の境界を確かめる。
    readyWaitMs?: number;
    now?: () => number;
  } = {},
): PaneClient {
  const { path } = options;
  const call: Caller = options.call ?? request;
  // 時刻補正で期限が伸びないよう、経過は単調時計で測る。
  const now = options.now ?? (() => performance.now());
  const readyWaitMs = options.readyWaitMs ?? AGENT_READY_WAIT_MS;
  const sendKeys = ({ paneId, keys }: SendKeysOptions) =>
    call("pane.send_keys", { pane_id: paneId, keys }, { path }).then(() => undefined);

  return {
    async read({ paneId, source, lines }) {
      const result = await call<unknown>(
        "pane.read",
        {
          pane_id: paneId,
          source,
          format: "ansi",
          strip_ansi: false,
          ...(lines === undefined ? {} : { lines }),
        },
        { path },
      );
      return parsePaneRead(result, paneId);
    },
    async send({ paneId, text, submit }) {
      // 文字と Enter を 1 リクエストで送る。2 回に分けると、間で失敗したときに
      // 文字だけが残って再送で重複する。
      const params = submit
        ? { pane_id: paneId, text, keys: ["enter"] }
        : { pane_id: paneId, text };
      await call("pane.send_input", params, { path });
    },
    // コマンド文字列を送り、候補メニューが開いてから確定の Enter を送る。1 リクエストで
    // 2 回の Enter を送ると、2 回目が候補メニューの描画前に処理されて確定しない。
    async sendCommand({ paneId, text }) {
      await call("pane.send_input", { pane_id: paneId, text, keys: ["enter"] }, { path });
      await new Promise((resolve) => setTimeout(resolve, OPENCODE_COMMAND_SETTLE_MS));
      await call("pane.send_keys", { pane_id: paneId, keys: ["enter"] }, { path });
    },
    async focus({ paneId }) {
      // target はエージェント名も受けるが、hwc が持つのはペイン id だけ。
      await call("agent.focus", { target: paneId }, { path });
    },
    sendKeys,
    // Herdr は Esc を esc として受ける。文字は送らず、キーだけを送る。OpenCode は
    // 1 回目で「esc again to interrupt」の中断待ちになり、2 回目で止まる。
    stop: ({ paneId, agent }) =>
      sendKeys({ paneId, keys: agent === "opencode" ? ["esc", "esc"] : ["esc"] }),
    // シェルの前景プロセスを止める。Herdr のキー名は C-c で、PTY に SIGINT として届く。
    interrupt: ({ paneId }) => sendKeys({ paneId, keys: ["C-c"] }),
    async process({ paneId }) {
      const result = await call<unknown>("pane.process_info", { pane_id: paneId }, { path });
      const { process, pids } = parseProcessInfo(result, paneId);
      if (!process.running) return process;
      return { ...process, ports: await listeningPorts(pids) };
    },
    async clear({ paneId }) {
      // 画面とスクロールバックを消すだけで、PTY には何も送らない。実行中のコマンドは止まらない。
      await call("pane.clear", { pane_id: paneId }, { path });
    },
    async confirmFolderTrust({ paneId }) {
      await sendKeys({ paneId, keys: ["enter"] });
    },
    async close({ paneId }) {
      // ペインを閉じるとエージェントのプロセスも終わる。開いていた作業は戻らない。
      await call("pane.close", { pane_id: paneId }, { path });
    },
    async exit({ paneId }) {
      // exec などで PTY 直下のエージェントを終了すると、スペースまで消えてしまう。
      const info = await call("pane.process_info", { pane_id: paneId }, { path });
      if (!hasParentShell(info, paneId)) {
        throw new HerdrError("agent_exit_unsafe", "cannot confirm a parent shell");
      }
      await reconcileAgentLaunch(call, paneId, path);
      // agent.prompt は実プロセスも検査し、シェルや要対応の画面への誤送信を拒否する。
      await call("agent.prompt", { target: paneId, text: "/quit" }, { path });
    },
    async directory({ paneId }) {
      const result = await call<unknown>("pane.get", { pane_id: paneId }, { path });
      return parsePaneDirectory(result, paneId);
    },
    async agentState({ paneId }) {
      const result = await call<unknown>("pane.get", { pane_id: paneId }, { path });
      return parsePaneAgent(result, paneId);
    },
    async createTab({ workspaceId }) {
      // focus は既定の false のまま。TUI を見ている人のフォーカスを奪わない。
      // cwd も指定せず、Herdr の terminal.new_cwd に任せる。
      const result = await call<unknown>("tab.create", { workspace_id: workspaceId }, { path });
      return parseTabCreated(result);
    },
    async startAgent({ paneId, kind, name, args, timeoutMs = 30_000, waitForShell = true }) {
      // エージェントの起動は TUI の準備完了まで待つ。通常のソケット期限（8 秒）では
      // 足りないので、Herdr 側の期限より少し長く取る。
      const params = {
        pane_id: paneId,
        kind,
        name,
        timeout_ms: timeoutMs,
        ...(args === undefined ? {} : { args }),
      };
      const deadline = Date.now() + AGENT_PANE_WAIT_MS;
      for (;;) {
        try {
          await call("agent.start", params, { path, timeoutMs: timeoutMs + 5_000 });
          return;
        } catch (error) {
          // 分割直後はシェルの準備待ち。別のペインが使われている場合も同じ code なので、
          // 期限までだけ試し、それ以上は失敗として返す。
          if (
            !waitForShell ||
            !(error instanceof HerdrError) ||
            error.code !== "agent_pane_busy" ||
            Date.now() >= deadline
          ) {
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, AGENT_PANE_RETRY_MS));
        }
      }
    },
    async prompt({ paneId, text, expectName, budgetMs }) {
      // 起動したばかりのエージェントは名前が付いても入力を断る（agent_not_ready）。起動した
      // 相手（expectName）のままであることを確かめながら、受け付けるまで待って 1 回だけ送る。
      // 待ちは budgetMs と上限の小さい方に収め、照会と送信自体も期限で切る。
      const deadline = now() + Math.min(budgetMs ?? readyWaitMs, readyWaitMs);
      let refusal: HerdrError | null = null;
      for (;;) {
        const beforeLookup = deadline - now();
        if (beforeLookup <= 0) {
          throw refusal ?? new HerdrError("agent_not_ready", `agent ${paneId} is not ready`);
        }
        const agent = await readAgent(
          call,
          paneId,
          path,
          Math.min(LAUNCH_RECONCILE_TIMEOUT_MS, beforeLookup),
        );
        if (agent.state === "missing") {
          // 起動した相手が消えた。待っても戻らない。
          throw refusal ?? new HerdrError("agent_not_found", `agent ${paneId} is gone`);
        }
        if (agent.state === "found" && agent.blocked) {
          throw new HerdrError("agent_blocked", "agent is waiting for an answer");
        }
        // 起動した相手のままでなければ送らない。名前を確かめられない間も送らない。
        if (agent.state === "found" && agent.name !== expectName) {
          throw new HerdrError("agent_changed", `pane ${paneId} has another agent`);
        }
        if (agent.state === "found") {
          const leftToSend = deadline - now();
          if (leftToSend <= 0) {
            throw refusal ?? new HerdrError("agent_not_ready", `agent ${paneId} is not ready`);
          }
          try {
            // 送り先はペインではなく、起動した相手の名前で指定する。照会と送信の間に相手が
            // 入れ替わっても、名前が無ければ Herdr が送らずに断る。
            await call(
              "agent.prompt",
              { target: expectName, text },
              { path, timeoutMs: Math.min(REQUEST_TIMEOUT_MS, leftToSend) },
            );
            return;
          } catch (error) {
            // 受け付けなかっただけなら、期限まで待って送り直す。期限切れは届いたか
            // 分からないので、そのまま返す（呼んだ側が unknown として扱う）。
            if (!isAgentNotReady(error)) throw error;
            refusal = error;
          }
        }
        const remaining = deadline - now();
        if (remaining <= 0) {
          throw refusal ?? new HerdrError("agent_not_ready", `agent ${paneId} is not ready`);
        }
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(AGENT_READY_RETRY_MS, remaining)),
        );
      }
    },
    async promptNow({ paneId, text }) {
      // 起動直後に idle のまま動かないペインは、agent.get を 1 回当てないと launch が
      // pending に残り agent_not_ready が返り続ける。
      await reconcileAgentLaunch(call, paneId, path);
      await call("agent.prompt", { target: paneId, text }, { path });
    },
    async rename({ paneId, label }) {
      // 作成直後の名付けと、メニューからの付け直しの両方で使う。
      await call("pane.rename", { pane_id: paneId, label }, { path });
    },
  };
}
