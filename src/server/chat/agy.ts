import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { stripAttachedFiles } from "../../shared/attachments";
import { asRecord, nonEmptyText } from "../../shared/json";
import { splitAgyModelId } from "../agy-model-id";
import { answersFromToolResult, askMessages } from "./claude-ask";
import {
  normalizeQuestionText,
  PENDING_MAX_OPTIONS,
  PENDING_MAX_QUESTIONS,
  questionPending,
} from "./claude-pending";
import type {
  ChatMessage,
  ChatPending,
  ChatPendingQuestion,
  ChatSnapshot,
  SessionChatClient,
} from "./contract";
import { ChatUnavailableError } from "./errors";
import { limitMessages } from "./limit";

// 会話 ID はパスに連結する。UUID の形だけを通し、`..` や区切り文字を含む値は読みに行かない。
const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// transcript は追記され続ける。16MB を超える会話は末尾だけを読み、先頭を切ったことを
// truncated で知らせる。増分読みは、大きな会話で表示が重いと分かってから足す。
export const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024;

// 追記が止まった会話を開き直したときに、同じファイルを読み直さない。
const MAX_PROJECTIONS = 8;

const REQUEST_OPEN = "<USER_REQUEST>";
const REQUEST_CLOSE = "</USER_REQUEST>";

const ASK_QUESTION = "ask_question";
// ダイアログの回答済みの結果。質問ごとに `A<番号>: <答え>` が並び、複数選択の答えは `, ` でつなぐ。
// スキップしたときの答えは、この固定の文言になる（agy 1.5.20 で確認）。
const ANSWER_LINE = /^A(\d+): (.*)$/;
const COMPLETED_AT = /^Completed At: (\S+)$/m;
const SKIPPED = "User Skipped";

// 質問を出したステップ。人間の答えを待つ間は、このステップが transcript の末尾になる。
type AskCall = { toolUseId: string; questions: ChatPendingQuestion[]; at: number };

type Projection = { size: number; mtimeMs: number; inode: number; snapshot: ChatSnapshot };

// `transcript.jsonl` は 1 行 1 ステップで、ステップが終わってから書かれる（docs/adr/antigravity-integration.md）。
// 読むのは利用者の入力（USER_INPUT）とモデルの応答本文（PLANNER_RESPONSE の content）だけ。
// ツールの呼び出しと結果、thinking、system の行は会話に出さない。例外は ask_question で、
// 答えを待つ間は pending に、答えが出た後は質問と回答の組として会話へ合成する。
export function parseAgyTranscript(
  text: string,
  clipped: boolean,
): { messages: ChatMessage[]; model: string | null; pending?: ChatPending } {
  const lines = text.split("\n");
  // 末尾だけを読んだときの先頭の行は、途中から始まっている。
  if (clipped) lines.shift();

  const messages: ChatMessage[] = [];
  let model: string | null = null;
  let ask: AskCall | null = null;
  for (const line of lines) {
    if (line === "") continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      // 追記の途中で読むと、末尾の行は書きかけのことがある。次の読み取りで揃う。
      continue;
    }
    const record = asRecord(row);
    if (record === null || typeof record.step_index !== "number") continue;
    const id = String(record.step_index);
    const at = typeof record.created_at === "string" ? Date.parse(record.created_at) : Number.NaN;
    const time = Number.isFinite(at) ? at : 0;
    // 質問の直後の行だけが、その結果になる。それ以外の行が続いたら、答えは読めない。
    const waiting = ask;
    ask = null;

    if (record.type === "USER_INPUT" && typeof record.content === "string") {
      const request = userRequest(record.content);
      if (request === null) continue;
      const { text: body, attachments } = stripAttachedFiles(request);
      if (body === "" && attachments.length === 0) continue;
      messages.push({
        id,
        role: "user",
        text: body,
        at: time,
        ...(attachments.length === 0
          ? {}
          : { attachments: attachments.map((name) => ({ name, size: null })) }),
      });
    } else if (record.type === "PLANNER_RESPONSE") {
      model = nonEmptyText(record.model) ?? model;
      const content = nonEmptyText(record.content);
      if (content !== null) messages.push({ id, role: "agent", text: content, at: time });
      ask = askCall(record, id, time);
    } else if (
      record.type === "GENERIC" &&
      waiting !== null &&
      typeof record.content === "string"
    ) {
      messages.push(...answeredMessages(waiting, record.content, time));
    }
  }

  // 末尾が質問のままなら、人間の答えを待っている。ダイアログが画面に残っているかは、
  // transcript からは分からない（BFF が画面と重ねて確かめる）。
  const pending: ChatPending | undefined =
    ask === null
      ? undefined
      : {
          kind: "question",
          toolUseId: ask.toolUseId,
          tool: "ask_question",
          questions: ask.questions,
        };
  return { messages, model, ...(pending === undefined ? {} : { pending }) };
}

// 質問は ask_question の呼び出し 1 つだけのステップで読む。ほかのツールと同じステップに
// あると、どの結果が質問のものか決められない。質問数と選択肢数は、切り詰めずに上限内の
// ものだけを読む。切ると、末尾の Write-in の位置が画面とずれて、別の項目を押してしまう。
function askCall(record: Record<string, unknown>, id: string, at: number): AskCall | null {
  const calls = record.tool_calls;
  if (!Array.isArray(calls) || calls.length !== 1) return null;
  const call = asRecord(calls[0]);
  const args = asRecord(call?.args);
  if (call?.name !== ASK_QUESTION || typeof args?.questions !== "string") return null;

  let raw: unknown;
  try {
    raw = JSON.parse(args.questions);
  } catch {
    // 長い引数は切り詰められる（truncated_fields）。壊れた JSON は質問として読まない。
    return null;
  }
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PENDING_MAX_QUESTIONS) return null;

  const questions: unknown[] = [];
  for (const item of raw) {
    const question = asRecord(item);
    const options = question?.options;
    if (question === null || !Array.isArray(options)) return null;
    if (options.length === 0 || options.length > PENDING_MAX_OPTIONS) return null;
    if (!options.every((option) => typeof option === "string")) return null;
    questions.push({
      question: question.question,
      multiSelect: question.is_multi_select === true,
      options: options.map((label) => ({ label })),
    });
  }

  const toolUseId = `agy:${id}`;
  const pending = questionPending(toolUseId, { questions });
  if (pending?.kind !== "question") return null;
  return { toolUseId, questions: pending.questions, at };
}

// 結果の行から答えを読み戻し、質問と回答の組として会話へ合成する。スキップや、答えの
// 欠けた結果は回答として扱わない。
function answeredMessages(ask: AskCall, content: string, rowAt: number): ChatMessage[] {
  const byQuestion: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const match = ANSWER_LINE.exec(line);
    const question = match === null ? undefined : ask.questions[Number(match[1]) - 1];
    if (match === null || question === undefined) continue;
    byQuestion[normalizeQuestionText(question.question)] = match[2]!;
  }
  if (Object.values(byQuestion).includes(SKIPPED)) return [];

  const answers = answersFromToolResult(ask.questions, byQuestion);
  if (answers === null) return [];
  const completed = COMPLETED_AT.exec(content)?.[1];
  const completedAt = completed === undefined ? Number.NaN : Date.parse(completed);
  return askMessages({
    toolUseId: ask.toolUseId,
    questions: ask.questions,
    answers,
    questionAt: ask.at,
    answerAt: Number.isFinite(completedAt) ? completedAt : rowAt,
  });
}

// 利用者の入力は `<USER_REQUEST>` で包まれ、その後ろに時刻や設定変更の注記が続く。
// 閉じタグは最後の 1 つを取る。本文に同じ文字列があっても、注記側には現れない。
function userRequest(content: string): string | null {
  if (!content.startsWith(REQUEST_OPEN)) return null;
  const end = content.lastIndexOf(REQUEST_CLOSE);
  if (end < REQUEST_OPEN.length) return null;
  // タグの直後と直前の改行は CLI が足した区切りで、本文ではない。
  return content.slice(REQUEST_OPEN.length, end).replace(/^\n/, "").replace(/\n$/, "");
}

async function readTail(
  path: string,
  maxBytes: number,
): Promise<{ text: string; clipped: boolean; size: number; mtimeMs: number; inode: number }> {
  let handle: FileHandle;
  try {
    handle = await open(path, "r");
  } catch {
    throw new ChatUnavailableError("agy transcript was not found");
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new ChatUnavailableError("agy transcript is not a file");
    const length = Math.min(info.size, maxBytes);
    let text = "";
    if (length > 0) {
      const buffer = Buffer.allocUnsafe(length);
      const read = await handle.read(buffer, 0, length, info.size - length);
      text = buffer.subarray(0, read.bytesRead).toString("utf8");
    }
    return {
      text,
      clipped: info.size > maxBytes,
      size: info.size,
      mtimeMs: info.mtimeMs,
      inode: info.ino,
    };
  } catch (error) {
    if (error instanceof ChatUnavailableError) throw error;
    throw new ChatUnavailableError("agy transcript is not readable");
  } finally {
    await handle.close().catch(() => {
      // 読み取りは終わっている。閉じ損ねても次の要求で開き直せる。
    });
  }
}

export function createAgyChatClient(
  options: { root?: string; maxBytes?: number } = {},
): SessionChatClient {
  const maxBytes = options.maxBytes ?? MAX_TRANSCRIPT_BYTES;
  const projections = new Map<string, Projection>();
  const running = new Map<string, Promise<ChatSnapshot>>();

  const load = async (sessionId: string): Promise<ChatSnapshot> => {
    if (!CONVERSATION_ID.test(sessionId)) {
      throw new ChatUnavailableError("agy conversation id is invalid");
    }
    const path = join(
      options.root ?? agyRoot(),
      "brain",
      sessionId,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    const known = projections.get(path);
    const tail = await readTail(path, maxBytes);
    if (
      known !== undefined &&
      known.size === tail.size &&
      known.mtimeMs === tail.mtimeMs &&
      known.inode === tail.inode
    ) {
      return known.snapshot;
    }

    const parsed = parseAgyTranscript(tail.text, tail.clipped);
    // ステップ番号は新しい会話で再利用される。
    const limited = limitMessages(
      parsed.messages.map((message) => ({ ...message, id: `${sessionId}:${message.id}` })),
    );
    // reasoning の段階は応答の model に含まれる（`gemini-3.8-flash-low`）。起動時の選択と
    // 同じ形で出すため、ここで分ける。
    const model = parsed.model === null ? null : splitAgyModelId(parsed.model);
    const body: Omit<ChatSnapshot, "etag"> = {
      messages: limited.messages,
      model: model?.model ?? null,
      effort: model?.effort ?? null,
      truncated: tail.clipped || limited.truncated,
      // 応答の入力 tokens は読めるが、コンテキストの窓は transcript に無い。推測しない。
      context: null,
      compaction: null,
      ...(parsed.pending === undefined ? {} : { pending: parsed.pending }),
    };
    const etag = createHash("sha256").update(sessionId).update(JSON.stringify(body)).digest("hex");
    const snapshot: ChatSnapshot = { ...body, etag };
    projections.set(path, {
      size: tail.size,
      mtimeMs: tail.mtimeMs,
      inode: tail.inode,
      snapshot,
    });
    if (projections.size > MAX_PROJECTIONS) {
      const oldest = projections.keys().next().value;
      if (oldest !== undefined) projections.delete(oldest);
    }
    return snapshot;
  };

  return {
    // 取得の重複は同じ読み取りに相乗りする。
    snapshot(sessionId) {
      const pending = running.get(sessionId);
      if (pending) return pending;
      const settled = load(sessionId).finally(() => {
        if (running.get(sessionId) === settled) running.delete(sessionId);
      });
      running.set(sessionId, settled);
      return settled;
    },
  };
}

// 保存先は CLI の設定ディレクトリ。agy には移す環境変数が無いので、E2E だけが hwc の変数で
// 差し替える。
function agyRoot(): string {
  const configured = process.env.HWC_AGY_HOME;
  if (configured !== undefined && isAbsolute(configured)) return configured;
  return join(homedir(), ".gemini", "antigravity-cli");
}
