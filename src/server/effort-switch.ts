import {
  EFFORT_SWITCH_TIMEOUT_MS,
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
// ブラウザが諦めたあとに始めると、結果が届かないまま端末だけが変わる。確認の待ちと通信の余裕
// （2 秒）を残せる間だけ、送信・書き込みを始める。
const START_BUDGET_MS = EFFORT_SWITCH_TIMEOUT_MS - PI_TIMEOUT_MS - 2_000;

export type EffortOutcome =
  | { ok: true }
  // 400: 候補に無い。409: 待機中でない・入力欄が空でない・処理中・モデルが変わった。502: Herdr・
  // 会話・候補の取得に失敗した、始めるのが遅れた、または切り替えが済んだと確かめられなかった。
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
  // 今も切り替えてよい（Herdr の状態が idle か done で、宛先のセッションが同じ）か。要求の先頭に
  // 加えて、送信・書き込みの直前にも呼ぶ。候補の取得の間に、別の端末から発言されうる。
  ready: () => boolean;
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

  // 端末やサービスを変える直前の確かめ。時間がかかっていたり、状態が変わっていたりしたら、何も変えない。
  const refuseChange = (input: EffortSwitchInput, startedAt: number): EffortOutcome | null => {
    if (now() - startedAt > START_BUDGET_MS) return failure("start_too_late");
    return input.ready() ? null : conflict("not_idle");
  };

  // 入力欄の下書きに足すと、全体が 1 本のプロンプトになる。空と確かめられたときだけ送る。
  const sendThinking = async (
    input: EffortSwitchInput,
    startedAt: number,
  ): Promise<EffortOutcome | null> => {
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
    const refused = refuseChange(input, startedAt);
    if (refused !== null) return refused;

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
    startedAt: number,
    selection: ChatSelection,
  ): Promise<EffortOutcome | null> => {
    const chat = clients.chats.opencode!;
    // サービスの書き込みはモデルも指す。候補を読んだあとに別のモデルへ変わっていたら、読んだ側の
    // モデルを書き戻してしまうので、書く直前に読み直して、候補を確かめたモデルと同じときだけ書く。
    let current: ChatSelection | null;
    try {
      current = await chat.selection!(input.sessionId);
    } catch {
      return failure("chat_unavailable");
    }
    if (
      current?.model.provider !== selection.model.provider ||
      current.model.id !== selection.model.id
    ) {
      return conflict("model_changed");
    }
    const refused = refuseChange(input, startedAt);
    if (refused !== null) return refused;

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
    const startedAt = now();
    if (!input.ready()) return conflict("not_idle");

    const read = await choices(input);
    if (!read.ok) return read;
    const { efforts, ...selection } = read.choices;
    if (!efforts.includes(input.request.effort)) {
      return { ok: false, status: 400, error: "effort_not_available" };
    }
    // 同じ値への `/thinking` は、pi がセッションに書かず、確かめる術が無い。
    if (selection.effort === input.request.effort) return { ok: true };

    const failed =
      input.agent === "pi"
        ? await sendThinking(input, startedAt)
        : await writeVariant(input, startedAt, selection);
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
