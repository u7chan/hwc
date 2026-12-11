import type { QuestionAnswer } from "../../shared/answer";
import { flatText } from "../../shared/flat-text";
import { asRecord, nonEmptyText } from "../../shared/json";
import { PENDING_MAX_OPTIONS, PENDING_MAX_QUESTIONS, pendingQuestions } from "./claude-pending";
import type { ChatPending, ChatPendingQuestion } from "./contract";

// サービスの API に上限は無い。カードの入力欄から無制限の本文を流さないための歯止め。
const CUSTOM_ANSWER_MAX = 2_000;

type FormField = {
  key: string;
  custom: boolean;
  // questions[i].options と同じ並びのサービス上の値。カードに出すラベルとは別に持つ。
  values: string[];
};

export type QuestionForm = {
  id: string;
  // questions と同じ並びで、質問 1 問が field 1 件。
  fields: FormField[];
  questions: ChatPendingQuestion[];
};

export type FormAnswer = Record<string, string | string[]>;

// `GET /api/session/<id>/form` の応答から、質問を出している form を 1 件読む。質問以外の form と、
// カードで答えられない形（数値・真偽値・選択肢の無い入力・条件付きの項目、上限超え）を含む
// form は待ちにしない。部分的に出すと、答えられない項目を残したまま TUI が待ち続ける。
export function questionFormOf(raw: unknown): QuestionForm | null {
  const data = asRecord(raw)?.data;
  if (!Array.isArray(data)) return null;
  for (const item of data) {
    const form = asRecord(item);
    if (form === null || asRecord(form.metadata)?.kind !== "question") continue;
    return parseForm(form);
  }
  return null;
}

export function pendingOf(form: QuestionForm): ChatPending {
  return {
    kind: "question",
    toolUseId: form.id,
    tool: "question",
    freeText: form.fields.every((field) => field.custom),
    questions: form.questions,
  };
}

// 回答を reply の本文にする。質問文と選択肢はカードに出したもの（form）で照合し、クライアントが
// 送った文言は使わない。全質問に 1 つずつ答えがない・選択肢に無いラベル・自由入力を許さない
// 質問への本文・単一選択に複数は null。
export function formAnswerOf(
  form: QuestionForm,
  answers: readonly QuestionAnswer[],
): FormAnswer | null {
  if (answers.length !== form.fields.length) return null;

  const entries: [string, string | string[]][] = [];
  for (const [index, field] of form.fields.entries()) {
    const question = form.questions[index];
    if (question === undefined) return null;
    const matches = answers.filter((answer) => answer.question === question.question);
    const answer = matches[0];
    if (matches.length !== 1 || answer === undefined) return null;

    const value =
      "text" in answer
        ? customValue(field, question, answer.text)
        : chosenValue(field, question, answer.labels);
    if (value === null) return null;
    entries.push([field.key, value]);
  }
  return Object.fromEntries(entries);
}

function customValue(
  field: FormField,
  question: ChatPendingQuestion,
  text: string,
): string | string[] | null {
  if (!field.custom) return null;
  const flat = flatText(text);
  if (flat === "" || Array.from(flat).length > CUSTOM_ANSWER_MAX) return null;
  return question.multiSelect ? [flat] : flat;
}

function chosenValue(
  field: FormField,
  question: ChatPendingQuestion,
  labels: readonly string[],
): string | string[] | null {
  if (labels.length === 0) return null;
  if (!question.multiSelect && labels.length !== 1) return null;
  if (new Set(labels).size !== labels.length) return null;
  const values: string[] = [];
  for (const label of labels) {
    const value = field.values[question.options.findIndex((option) => option.label === label)];
    if (value === undefined) return null;
    values.push(value);
  }
  return question.multiSelect ? values : (values[0] ?? null);
}

function parseForm(form: Record<string, unknown>): QuestionForm | null {
  const id = nonEmptyText(form.id);
  const rawFields = form.fields;
  if (id === null || !Array.isArray(rawFields)) return null;
  if (rawFields.length === 0 || rawFields.length > PENDING_MAX_QUESTIONS) return null;

  const fields: FormField[] = [];
  const inputs: unknown[] = [];
  for (const item of rawFields) {
    const field = asRecord(item);
    if (field === null) return null;
    const parsed = parseField(field);
    if (parsed === null) return null;
    fields.push(parsed.field);
    inputs.push(parsed.input);
  }

  const questions = pendingQuestions({ questions: inputs });
  if (questions === null) return null;
  // 回答は質問文とラベルで照合する。正規化で同じになるものがあると、どちらを選んだか決まらない。
  if (new Set(questions.map((question) => question.question)).size !== questions.length) {
    return null;
  }
  for (const question of questions) {
    if (new Set(question.options.map((option) => option.label)).size !== question.options.length) {
      return null;
    }
  }
  return { id, fields, questions };
}

function parseField(
  field: Record<string, unknown>,
): { field: FormField; input: Record<string, unknown> } | null {
  const key = nonEmptyText(field.key);
  if (key === null || field.hidden === true) return null;
  if (Array.isArray(field.when) && field.when.length > 0) return null;
  if (field.type !== "string" && field.type !== "multiselect") return null;
  const rawOptions = field.options;
  if (!Array.isArray(rawOptions) || rawOptions.length > PENDING_MAX_OPTIONS) return null;

  const values: string[] = [];
  const options: { label: string; description: unknown }[] = [];
  for (const item of rawOptions) {
    const option = asRecord(item);
    const value = nonEmptyText(option?.value);
    const label = nonEmptyText(option?.label);
    if (option === null || value === null || label === null) return null;
    values.push(value);
    options.push({ label, description: option.description });
  }

  // 質問文は description、見出しは title。description が無ければ title が質問文になる。
  const title = nonEmptyText(field.title);
  const description = nonEmptyText(field.description);
  const question = description ?? title;
  if (question === null) return null;
  return {
    field: { key, custom: field.custom === true, values },
    input: {
      question,
      header: description === null ? null : title,
      multiSelect: field.type === "multiselect",
      options,
    },
  };
}
