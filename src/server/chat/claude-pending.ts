import { asRecord } from "../../shared/json";
import type { ChatPending, ChatPendingQuestion } from "./contract";
import { oneLine, TOOL_SUMMARY_MAX, toolSummaryOf } from "./tool-call";

// 応答待ちのカードは 1 問ずつ画面に収める。モデルが書いた文字列の上限はここで決め、
// 超えた分は切り、制御文字を落として改行を空白にする。
export const PENDING_MAX_QUESTIONS = 4;
export const PENDING_MAX_OPTIONS = 10;
const PENDING_QUESTION_MAX = 2_000;
const PENDING_HEADER_MAX = 100;
const PENDING_LABEL_MAX = 500;
const PENDING_DESCRIPTION_MAX = 1_000;
const PENDING_TOOL_MAX = 100;

export const ASK_USER_QUESTION = "AskUserQuestion";

// 壊れた input はカードにしない。質問の代表としても出さない。
export function questionPending(toolUseId: string, input: unknown): ChatPending | null {
  const questions = pendingQuestions(input);
  if (questions === null) return null;
  return { kind: "question", toolUseId, tool: ASK_USER_QUESTION, questions };
}

// 質問文の突き合わせ用。カードと履歴の質問文と同じ正規化を通す。
export function normalizeQuestionText(value: string): string {
  return oneLine(value, PENDING_QUESTION_MAX);
}

// summary は toolSummary の結果か、保存された値。どちらも上限と正規化を通す。
export function toolPending(toolUseId: string, name: string, summary: unknown): ChatPending | null {
  const tool = oneLine(name, PENDING_TOOL_MAX);
  if (tool === "") return null;
  const text = oneLine(summary, TOOL_SUMMARY_MAX);
  return { kind: "tool", toolUseId, tool, summary: text === "" ? null : text };
}

// input 全体は出さない（Write の content など、本文が画面と通信に乗ってしまう）。
export function toolSummary(name: string, input: unknown): string | null {
  const summary = toolSummaryOf(name, input);
  return summary === "" ? null : summary;
}

// 保存されたカードを読み直すときの検証。書き手と同じ上限と正規化を通すので、手で書き換えた
// ファイルや、上限の違う版が書いたファイルでも、画面に出る形は変わらない。
export function parsePending(value: unknown): ChatPending | null {
  const record = asRecord(value);
  if (record === null || typeof record.toolUseId !== "string" || record.toolUseId === "") {
    return null;
  }
  if (record.kind === "question") return questionPending(record.toolUseId, record);
  if (record.kind === "tool" && typeof record.tool === "string") {
    return toolPending(record.toolUseId, record.tool, record.summary);
  }
  return null;
}

export function pendingQuestions(input: unknown): ChatPendingQuestion[] | null {
  const record = asRecord(input);
  if (record === null) return null;
  const raw = record.questions;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const questions: ChatPendingQuestion[] = [];
  for (const value of raw.slice(0, PENDING_MAX_QUESTIONS)) {
    const question = pendingQuestion(value);
    if (question === null) return null;
    questions.push(question);
  }
  return questions;
}

function pendingQuestion(value: unknown): ChatPendingQuestion | null {
  const record = asRecord(value);
  if (record === null) return null;
  const question = oneLine(record.question, PENDING_QUESTION_MAX);
  if (question === "") return null;
  const raw = record.options;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const options: ChatPendingQuestion["options"] = [];
  for (const value of raw.slice(0, PENDING_MAX_OPTIONS)) {
    const option = asRecord(value);
    if (option === null) return null;
    const label = oneLine(option.label, PENDING_LABEL_MAX);
    if (label === "") return null;
    const description = oneLine(option.description, PENDING_DESCRIPTION_MAX);
    options.push({ label, description: description === "" ? null : description });
  }

  const header = oneLine(record.header, PENDING_HEADER_MAX);
  return {
    question,
    header: header === "" ? null : header,
    multiSelect: record.multiSelect === true,
    options,
  };
}
