import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { asRecord } from "../shared/json";
import type { McpCallEntry } from "../shared/mcp";

// 読める件数と、ファイルに残す件数。MCP の呼び出しは会話 1 ターンに数件なので、
// 数百件で「いつ何が呼ばれたか」は追える。
export const MCP_CALL_LIMIT = 500;

// 引数の本文はこの長さで切る。機微な値が入り得るので、生では残さない。
export const MCP_ARG_HEAD_CHARS = 120;

export type McpCallLog = {
  append: (entry: McpCallEntry) => void;
  // 新しい順。
  read: () => McpCallEntry[];
};

function parseEntry(line: string): McpCallEntry | null {
  try {
    const value: unknown = JSON.parse(line);
    const entry = asRecord(value);
    if (entry === null) return null;
    if (typeof entry.at !== "number" || typeof entry.tool !== "string") return null;
    return entry as McpCallEntry;
  } catch {
    // 書きかけの末尾で、記録全体を失わない。
    return null;
  }
}

// 状態ディレクトリの追記ログ（docs/adr/state-storage.md）。呼び出しは hwc しか目撃できず、
// ほかに正が無いので、CLI の履歴の写しではなく記録として持つ。
export function createMcpCallLog(path: string): McpCallLog {
  let serial = 0;

  const lines = (): string[] =>
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line !== "");

  const replace = (keep: string[]) => {
    mkdirSync(dirname(path), { recursive: true });
    serial += 1;
    const tmp = `${path}.${process.pid}.${serial}.tmp`;
    try {
      writeFileSync(tmp, keep.map((line) => `${line}\n`).join(""), { mode: 0o600, flag: "wx" });
      renameSync(tmp, path);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
  };

  return {
    append: (entry) => {
      try {
        mkdirSync(dirname(path), { recursive: true });
        appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
        // 件数は毎回ファイルから数える。外から書き換えられても上限を外さない。呼び出しは
        // 会話 1 ターンに数件なので、500 行の読み直しは惜しまない。
        const kept = lines();
        if (kept.length > MCP_CALL_LIMIT) replace(kept.slice(-MCP_CALL_LIMIT));
      } catch {
        // 記録できないことで、委譲や起動を落とさない。
      }
    },
    read: () => {
      try {
        return (
          lines()
            .slice(-MCP_CALL_LIMIT)
            .flatMap((line) => {
              const entry = parseEntry(line);
              return entry === null ? [] : [entry];
            })
            // 並びは開始時刻。長い起動の途中に別の呼び出しが届いても、一覧と「新しい順」がずれない。
            // 同時刻は後に追記したものを上にする（sort は安定なので、反転してから並べ替える）。
            .reverse()
            .sort((a, b) => b.at - a.at)
        );
      } catch {
        return [];
      }
    },
  };
}

function head(value: unknown): { text: string; length: number } | null {
  if (typeof value !== "string" || value === "") return null;
  // 一覧で 1 行に収める。改行は空白に畳み、長さは元の文字列で数える。
  return {
    text: value.replace(/\s+/g, " ").trim().slice(0, MCP_ARG_HEAD_CHARS),
    length: value.length,
  };
}

function addHead(summary: McpCallEntry["args"], key: string, value: unknown) {
  const text = head(value);
  if (text === null) return;
  summary[`${key}Length`] = text.length;
  summary[`${key}Head`] = text.text;
}

// 後から読んで意味のある引数だけを残す。本文は先頭だけにし、生の値は置かない。
export function summarizeArgs(tool: string, args: unknown): McpCallEntry["args"] {
  const input = asRecord(args) ?? {};
  const summary: McpCallEntry["args"] = {};
  if (typeof input.target === "string") summary.target = input.target;
  if (tool === "delegate") {
    if (typeof input.reply === "boolean") summary.reply = input.reply;
    addHead(summary, "prompt", input.prompt);
  } else if (tool === "delegate_reply") {
    if (typeof input.status === "string") summary.status = input.status;
    addHead(summary, "body", input.body);
  } else if (tool === "launch_agent") {
    if (typeof input.role === "string") summary.role = input.role;
    if (typeof input.name === "string") summary.name = input.name;
  }
  return summary;
}
