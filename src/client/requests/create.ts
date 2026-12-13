import type { HandoffResult } from "../../shared/handoff";
import { type AgentKind, type AgentModel } from "../../shared/agents";
import { client, createWithIds, paneParam, withJson } from "../api";
import {
  toCreateError,
  toCreatedPane,
  toHandoffResult,
  toSpaceError,
  toStartError,
  type CreatePaneFailure,
  type CreateSpaceFailure,
  type StartAgentFailure,
} from "./panes-decode";

export type CreatePaneRequest = {
  name: string | null;
  agent: AgentKind | null;
  model: AgentModel | null;
  effort: string | null;
  // 起動は後続の /agent に任せる。BFF はこの印があっても、選んだモデルの検査だけを行う。
  deferStart?: boolean;
  // Claude を向ける接続先の id。省くと指定なし。
  endpoint?: string;
};

// 既存のシェルペインで起動する要求。ペインは作らず名前も変えない。
export type StartAgentRequest = {
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  autoReview: boolean;
  waitForShell: boolean;
  // 起動の後に、このペインの会話を引継ぎ文にして BFF が送る。
  handoffFrom: string | null;
  // 選んだシステムプロンプトの id。選ばなかったら null。
  promptId: string | null;
  // Claude を向ける接続先の id。指定なしは null。
  endpoint: string | null;
};

// handoff は引継ぎ元を指定したときだけ持つ。
export type StartAgentOutcome =
  | { ok: true; handoff: HandoffResult | null }
  | { ok: false; error: StartAgentFailure };

export type CreatePaneOutcome =
  | { ok: true; paneId: string }
  | { ok: false; error: CreatePaneFailure; paneId: string | null };

// エージェント起動・分割・リネーム・シェル準備待ちを含めた最悪値を覆う。ここを短くすると、
// ペインができた後にクライアントだけ諦めて、再試行で 2 枚目を作ってしまう。
export const CREATE_TIMEOUT_MS = 65_000;

// モデル指定時は cwd と候補を確認し、effort 指定なら対応段階も再取得する。
export const MODEL_CREATE_TIMEOUT_MS = 120_000;

// 拒否された引継ぎ文を送り直す。BFF は応答の予算（30 秒）の中で照会・起動待ち・送信を行い、
// 始めた照会が自前の期限までかかってもこの内側に収まる。ここで打ち切ると、拒否を「届いたか
// 分からない」に変えて再送ボタンを消してしまう。
export const HANDOFF_RETRY_TIMEOUT_MS = 60_000;

// 引継ぎ付きの起動。agent.start の待ちに、BFF の応答の予算（30 秒）を足しても収まる期限。
export const HANDOFF_START_TIMEOUT_MS = 120_000;

export async function createPane(
  paneId: string,
  request: CreatePaneRequest,
): Promise<CreatePaneOutcome> {
  const signal = AbortSignal.timeout(
    request.model === null ? CREATE_TIMEOUT_MS : MODEL_CREATE_TIMEOUT_MS,
  );
  try {
    const input = { ...paneParam(paneId), json: request };
    const response = await client.api.panes[":id"]["create-tab"].$post(input, {
      init: { signal },
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, ...toCreateError(body) };
    const created = toCreatedPane(body);
    return created === null
      ? { ok: false, error: "failed", paneId: null }
      : { ok: true, paneId: created };
  } catch {
    // WebKit は AbortSignal.timeout で中断した fetch を TimeoutError ではなく AbortError で
    // 返す。reject の名前ではなく signal 自体を見て、ペインができているか確認できない
    // 期限切れを通常の失敗と分ける。
    return { ok: false, error: signal.aborted ? "timeout" : "failed", paneId: null };
  }
}

// 既存のシェルペインでエージェントを起動する。分割は無いが、起動の待ちとモデル指定時の
// 再検証を含むので、作成と同じ期限で待つ。分割直後は waitForShell でシェルの準備も待つ。
export async function startAgent(
  paneId: string,
  request: StartAgentRequest,
): Promise<StartAgentOutcome> {
  const createTimeout = request.model === null ? CREATE_TIMEOUT_MS : MODEL_CREATE_TIMEOUT_MS;
  const signal = AbortSignal.timeout(
    request.handoffFrom === null
      ? createTimeout
      : Math.max(createTimeout, HANDOFF_START_TIMEOUT_MS),
  );
  try {
    const input = { ...paneParam(paneId), json: request };
    const response = await client.api.panes[":id"].agent.$post(input, { init: { signal } });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: toStartError(body) };
    return { ok: true, handoff: request.handoffFrom === null ? null : toHandoffResult(body) };
  } catch {
    // 起動したか確認できない。ペインは残るので、状態を見てからやり直してもらう。
    return { ok: false, error: signal.aborted ? "timeout" : "failed" };
  }
}

export async function retryHandoff(paneId: string): Promise<HandoffResult> {
  try {
    const response = await client.api.panes[":id"]["retry-handoff"].$post(paneParam(paneId), {
      headers: { "content-type": "application/json" },
      init: { signal: AbortSignal.timeout(HANDOFF_RETRY_TIMEOUT_MS) },
    });
    const body: unknown = await response.json().catch(() => null);
    // 応答が読めなければ、届いたか分からないものとして扱う。
    return response.ok ? toHandoffResult(body) : { result: "unknown" };
  } catch {
    return { result: "unknown" };
  }
}

export type CreateSpaceOutcome =
  | { ok: true; workspaceId: string; paneId: string }
  | { ok: false; error: CreateSpaceFailure; workspaceId: string | null; paneId: string | null };

// ツリーのフォルダを作業ディレクトリにしたスペースを作る。path はツリーの根からの相対パス。
export function createSpace(
  paneId: string,
  request: { path: string; name: string | null },
): Promise<CreateSpaceOutcome> {
  return createWithIds(
    (signal) =>
      client.api.panes[":id"]["create-space"].$post(withJson(paneParam(paneId), request), {
        init: { signal },
      }),
    toSpaceError,
    CREATE_TIMEOUT_MS,
  );
}
