import {
  type EffortChoices,
  type EffortSwitchAgent,
  type EffortSwitchRequest,
  thinkingCommand,
} from "../shared/effort-switch";
import type { AgentModelsClient } from "./agent-models";
import type { ChatSelection, SessionChatClient } from "./chat/contract";
import type { PaneClient } from "./herdr/panes";
import { isPiEditorEmpty } from "./pi-editor";

// pi は `/thinking` を送ってから、セッションに `thinking_level_change` を書くまでが速い（実機 1.8.0）。
// 書かれなければ、入力が別の画面に取られたなどで、変わっていない。
const PI_TIMEOUT_MS = 5_000;
const POLL_INTERVAL_MS = 100;

export type EffortOutcome =
  | { ok: true }
  // 400: 候補に無い。409: 待機中でない・入力欄が空でない・処理中。502: Herdr・会話・候補の
  // 取得に失敗した、または切り替えが済んだと確かめられなかった。
  | { ok: false; status: 400 | 409 | 502; error: string };

export type ChoicesOutcome =
  | { ok: true; choices: EffortChoices }
  | { ok: false; status: 409 | 502; error: string };

export type EffortInput = {
  agent: EffortSwitchAgent;
  // pi は読んだセッションの path、opencode はセッション id。
  sessionId: string;
  // 候補を読むペインの作業ディレクトリ。
  directory: string;
};

export type EffortSwitchInput = EffortInput & {
  paneId: string;
  // Herdr の状態が idle か done のときだけ切り替える。
  idle: boolean;
  request: EffortSwitchRequest;
};

type Clients = {
  panes: Pick<PaneClient, "read" | "send">;
  chats: Partial<Record<EffortSwitchAgent, SessionChatClient>>;
  models: Pick<AgentModelsClient, "efforts">;
};

export type EffortSwitcher = ReturnType<typeof createEffortSwitcher>;

// 実行中のエージェントのモデルは変えず、effort だけを切り替える（docs/adr/agent-input.md）。
// 候補はセッションのモデルから引き、候補にある値だけを通す。完了はセッションの値を読み直して
// 確かめ、確かめられなければ成功にしない。
export function createEffortSwitcher(
  clients: Clients,
  options: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    pollIntervalMs?: number;
    piTimeoutMs?: number;
  } = {},
) {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  const piTimeoutMs = options.piTimeoutMs ?? PI_TIMEOUT_MS;

  const inFlight = new Set<string>();

  const choices = async (input: EffortInput): Promise<ChoicesOutcome> => {
    const chat = clients.chats[input.agent];
    if (chat?.selection === undefined) return conflict("not_available");
    let selection: ChatSelection | null;
    try {
      selection = await chat.selection(input.sessionId);
    } catch {
      return failure("chat_unavailable");
    }
    if (selection === null) return conflict("model_unknown");
    try {
      const efforts = await clients.models.efforts(input.agent, selection.model, input.directory);
      return { ok: true, choices: { ...selection, efforts } };
    } catch {
      return failure("efforts_unavailable");
    }
  };

  // 入力欄の下書きに足すと、全体が 1 本のプロンプトになる。空と確かめられたときだけ送る。
  const sendThinking = async (input: EffortSwitchInput): Promise<EffortOutcome | null> => {
    const chat = clients.chats.pi!;
    const command = thinkingCommand(input.request.effort);
    if (command === null) return { ok: false, status: 400, error: "effort_not_available" };
    let screen: string;
    try {
      screen = (await clients.panes.read({ paneId: input.paneId, source: "detection" })).text;
    } catch {
      return failure("screen_unreadable");
    }
    if (!isPiEditorEmpty(screen)) return conflict("input_not_empty");

    const sentAt = now();
    try {
      await clients.panes.send({ paneId: input.paneId, text: command, submit: true });
    } catch {
      return failure("send_failed");
    }

    const deadline = sentAt + piTimeoutMs;
    for (;;) {
      await sleep(pollIntervalMs);
      try {
        if ((await chat.selection!(input.sessionId))?.effort === input.request.effort) return null;
      } catch {
        return failure("chat_unavailable");
      }
      if (now() >= deadline) return failure("switch_unconfirmed");
    }
  };

  const writeVariant = async (
    input: EffortSwitchInput,
    selection: ChatSelection,
  ): Promise<EffortOutcome | null> => {
    const chat = clients.chats.opencode!;
    try {
      await chat.writeEffort!(input.sessionId, selection.model, input.request.effort);
    } catch {
      return failure("write_failed");
    }
    try {
      const written = await chat.selection!(input.sessionId);
      return written?.effort === input.request.effort ? null : failure("switch_unconfirmed");
    } catch {
      return failure("chat_unavailable");
    }
  };

  const run = async (input: EffortSwitchInput): Promise<EffortOutcome> => {
    if (!input.idle) return conflict("not_idle");

    const read = await choices(input);
    if (!read.ok) return read;
    const { efforts, ...selection } = read.choices;
    if (!efforts.includes(input.request.effort)) {
      return { ok: false, status: 400, error: "effort_not_available" };
    }
    // 同じ値への `/thinking` は、pi がセッションに書かず、確かめる術が無い。
    if (selection.effort === input.request.effort) return { ok: true };

    const failed =
      input.agent === "pi" ? await sendThinking(input) : await writeVariant(input, selection);
    return failed ?? { ok: true };
  };

  return {
    choices,
    async switch(input: EffortSwitchInput): Promise<EffortOutcome> {
      // ペインごとに 1 本。重ねて送ると、2 つの `/thinking` が入力欄で混ざる。
      if (inFlight.has(input.paneId)) return conflict("in_progress");
      inFlight.add(input.paneId);
      try {
        return await run(input);
      } finally {
        inFlight.delete(input.paneId);
      }
    },
  };
}

function conflict(error: string): { ok: false; status: 409; error: string } {
  return { ok: false, status: 409, error };
}

function failure(error: string): { ok: false; status: 502; error: string } {
  return { ok: false, status: 502, error };
}
