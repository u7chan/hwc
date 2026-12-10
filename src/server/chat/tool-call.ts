import { basename } from "node:path";
import { flatText } from "../../shared/flat-text";
import { asRecord } from "../../shared/json";

// 会話に出すツール呼び出しの 1 行要約の長さ（コードポイント）。
export const TOOL_SUMMARY_MAX = 200;

// ツール名から、要約と帯の対象にする input の欄を引く唯一の表。キーは小文字で、版の差
// （task は agent の旧名）はここに並べる。ここに無いツールは要約も対象も持たない。
// content・old_string・patch・prompt のように本文を運ぶ欄は載せない。
type ToolArgs = {
  // 承認待ちのカードと会話の 1 行要約に使う欄。
  summary?: string;
  // 実行中の帯に添える欄。パスは末尾の名前だけを出す。
  target?: { field: string; baseName?: true };
};

const TOOL_ARGS: Record<string, ToolArgs> = {
  bash: { summary: "command", target: { field: "description" } },
  task: { summary: "description", target: { field: "description" } },
  agent: { summary: "description", target: { field: "description" } },
  read: { summary: "file_path", target: { field: "file_path", baseName: true } },
  edit: { summary: "file_path", target: { field: "file_path", baseName: true } },
  write: { summary: "file_path", target: { field: "file_path", baseName: true } },
  webfetch: { summary: "url" },
  // 検索式（pattern）は、帯には出さない。コマンドの本文と同じく、会話の内容そのものになる。
  grep: { summary: "pattern", target: { field: "path", baseName: true } },
  glob: { summary: "pattern", target: { field: "path", baseName: true } },
};

// モデルが書いた文字列を 1 行にして上限で切る。Markdown や HTML は描く側がテキストとして置く。
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return Array.from(flatText(value)).slice(0, max).join("");
}

function argsOf(name: string): ToolArgs | undefined {
  return TOOL_ARGS[name.toLowerCase()];
}

// 欄の値を引くだけ。長さの扱いは呼び手が決める。
function fieldOf(input: unknown, field: string | undefined): string {
  const record = asRecord(input);
  if (record === null || field === undefined) return "";
  const value = record[field];
  return typeof value === "string" ? value : "";
}

export function toolSummaryOf(name: string, input: unknown): string {
  return oneLine(fieldOf(input, argsOf(name)?.summary), TOOL_SUMMARY_MAX);
}

// パスの欄は末尾の名前にする。"." と ".." は名前として出さない。
export function toolTargetOf(name: string, input: unknown): string {
  const target = argsOf(name)?.target;
  const value = fieldOf(input, target?.field).trim();
  if (target?.baseName !== true || value === "") return value;
  const base = basename(value);
  return base === "." || base === ".." ? "" : base;
}
