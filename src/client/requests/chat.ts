import type { ChatSnapshot } from "../../server/chat/contract";
import type { AnswerRequest } from "../../shared/answer";
import {
  EFFORT_SWITCH_TIMEOUT_MS,
  type EffortChoices,
  type EffortSwitchRequest,
} from "../../shared/effort-switch";
import type { ModelSwitchRequest } from "../../shared/model-switch";
import { parsePaneActivity, type PaneActivity } from "../../shared/activity";
import {
  client,
  paneParam,
  postStatus,
  toErrorText,
  withJson,
  type BodyResponse,
  type PostStatusResult,
} from "../api";
import { toChatSnapshot } from "../chat-decode";
import { toEffortChoices } from "../effort-switch";
import { toModelInfo, type ModelInfo } from "./panes-decode";

// 実行中は返答が届き続けるので短く、待機中は追記が無いので長く寝かせる。
export const CHAT_POLL_ACTIVE_MS = 2_000;
export const CHAT_POLL_IDLE_MS = 5_000;
// 実行中の段階は 1 秒で十分。thinking の末尾が追いつく程度に短くする。
export const ACTIVITY_POLL_MS = 1_000;

export type ChatRead =
  | { kind: "snapshot"; snapshot: ChatSnapshot }
  | { kind: "unchanged" }
  | { kind: "unavailable" };

// 304 は本文が無いだけで、手元の会話をそのまま使う。それ以外の失敗は、会話を出せない
// 応答として扱い、端末出力へ切り替える。
export function chatOutcome(status: number): ChatRead["kind"] {
  if (status === 304) return "unchanged";
  if (status >= 200 && status < 300) return "snapshot";
  return "unavailable";
}

export async function readChat(
  paneId: string,
  etag: string | null,
  signal?: AbortSignal,
): Promise<ChatRead> {
  const headers: Record<string, string> = {};
  // 手元に会話が無いのに 304 を返させない。条件は持っているときだけ付ける。
  if (etag !== null) headers["if-none-match"] = `"${etag}"`;
  const response = await client.api.panes[":id"].chat.$get(paneParam(paneId), {
    headers,
    init: { signal },
  });
  const outcome = chatOutcome(response.status);
  if (outcome === "unchanged") return { kind: "unchanged" };
  if (outcome === "unavailable") return { kind: "unavailable" };
  const snapshot = toChatSnapshot(await response.json());
  if (snapshot === null) return { kind: "unavailable" };
  return { kind: "snapshot", snapshot };
}

// BFF は Esc で閉じて pending が消えるのを最大 3 秒待ってから本文を送る。その上限と通信を
// 覆い、返らない経路でカードを回し続けない。
export const ANSWER_TIMEOUT_MS = 15_000;

export type AnswerResult = PostStatusResult;

export function answerQuestion(paneId: string, request: AnswerRequest): Promise<AnswerResult> {
  return postStatus(
    (signal) =>
      client.api.panes[":id"]["answer-question"].$post(withJson(paneParam(paneId), request), {
        init: { signal },
      }),
    ANSWER_TIMEOUT_MS,
  );
}

export const EDIT_TIMEOUT_MS = 15_000;

export type EditMessageResult = { ok: true } | { ok: false; error: string; rewound: boolean };

function editRequest(paneId: string, messageId: string, requestId: string, text: string) {
  return { ...paneParam(paneId), json: { messageId, requestId, text } };
}

// 編集は rewind の marker 待ち（BFF で最大 10 秒）を含むので、送信より長く待つ。
export async function editMessage(
  paneId: string,
  messageId: string,
  requestId: string,
  text: string,
): Promise<EditMessageResult> {
  try {
    const response = await client.api.panes[":id"]["edit-message"].$post(
      editRequest(paneId, messageId, requestId, text),
      { init: { signal: AbortSignal.timeout(EDIT_TIMEOUT_MS) } },
    );
    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
      rewound?: unknown;
    } | null;
    return {
      ok: false,
      error: toErrorText(body, "edit_failed"),
      rewound: body?.rewound === true,
    };
  } catch {
    return { ok: false, error: "network", rewound: false };
  }
}

// BFF は `/model` の完了を最大 8 秒、`/effort` の結果を最大 5 秒待つ。その上限と通信を覆い、
// 返らない経路でダイアログを回し続けない。
export const SWITCH_MODEL_TIMEOUT_MS = 20_000;

export type SwitchModelResult = PostStatusResult;

export function switchModel(
  paneId: string,
  request: ModelSwitchRequest,
): Promise<SwitchModelResult> {
  return postStatus(
    (signal) =>
      client.api.panes[":id"]["switch-model"].$post(withJson(paneParam(paneId), request), {
        init: { signal },
      }),
    SWITCH_MODEL_TIMEOUT_MS,
  );
}

// 失敗の理由は 409 の中で分かれる（入力欄に文字が残っているなど）ので、本文の error も返す。
export type SwitchEffortResult = { ok: true } | { ok: false; status: number; error: string | null };

export async function switchEffort(
  paneId: string,
  request: EffortSwitchRequest,
): Promise<SwitchEffortResult> {
  try {
    const response = await client.api.panes[":id"]["switch-effort"].$post(
      withJson(paneParam(paneId), request),
      { init: { signal: AbortSignal.timeout(EFFORT_SWITCH_TIMEOUT_MS) } },
    );
    if (response.ok) return { ok: true };
    const body: unknown = await response.json().catch(() => null);
    return { ok: false, status: response.status, error: toErrorText(body, null) };
  } catch {
    return { ok: false, status: 0, error: null };
  }
}

// 選べる effort は、セッションのモデルから BFF が引く。読めなかった理由は status で分かれる
// （409 は会話にまだモデルが無い。0 は通信の失敗）。
export type EffortChoicesRead =
  | { ok: true; choices: EffortChoices }
  | { ok: false; status: number };

export async function readEffortChoices(
  paneId: string,
  signal: AbortSignal,
  refresh = false,
): Promise<EffortChoicesRead> {
  try {
    const query = { query: refresh ? { refresh: "1" } : {} };
    const response = await client.api.panes[":id"]["effort-choices"].$get(
      { ...paneParam(paneId), ...query },
      { init: { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) } },
    );
    if (!response.ok) return { ok: false, status: response.status };
    const choices = toEffortChoices(await response.json());
    return choices === null ? { ok: false, status: 0 } : { ok: true, choices };
  } catch {
    return { ok: false, status: 0 };
  }
}

// 会話にモデルが載るまでの表示の補い。エンドポイントと、その意味だけが違う。
async function readModelInfo(
  read: (init: { signal: AbortSignal }) => Promise<BodyResponse>,
  signal: AbortSignal,
): Promise<ModelInfo | null> {
  try {
    const response = await read({ signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    return response.ok ? toModelInfo(await response.json()) : null;
  } catch {
    return null;
  }
}

export function readDefaultModel(paneId: string, signal: AbortSignal): Promise<ModelInfo | null> {
  return readModelInfo(
    (init) => client.api.panes[":id"]["default-model"].$get(paneParam(paneId), { init }),
    signal,
  );
}

// hwc から起動したときの指定は、会話がまだ読めない間の表示を補う。Claude は最初の
// メッセージまで transcript を作らないため、その間は会話ではなく端末出力になる。
export function readLaunchModel(paneId: string, signal: AbortSignal): Promise<ModelInfo | null> {
  return readModelInfo(
    (init) => client.api.panes[":id"]["launch-model"].$get(paneParam(paneId), { init }),
    signal,
  );
}

// 会話とは別の使い捨ての取得口。ETag も持たず、取れなければ null に畳む。
export type ActivityRead = { activity: PaneActivity | null; session: string | null };

export async function readActivity(paneId: string, signal?: AbortSignal): Promise<ActivityRead> {
  const response = await client.api.panes[":id"].activity.$get(paneParam(paneId), {
    init: { signal },
  });
  if (!response.ok) throw new Error(`activity: ${response.status}`);
  const body = (await response.json()) as { activity?: unknown; session?: unknown };
  return {
    activity: parsePaneActivity(body.activity),
    session: parseActivitySession(body.session),
  };
}

// 保持中の値と比べるだけの id。空文字と制御文字は捨てる。
export function parseActivitySession(value: unknown): string | null {
  return typeof value === "string" && value !== "" && !/\p{Cc}/u.test(value) ? value : null;
}
