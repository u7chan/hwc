import type { McpCallEntry } from "../shared/mcp";

const pad = (value: number) => String(value).padStart(2, "0");

// 今日の分は時:分、前の日は月日を添える。500 件は数日にわたるので、時:分だけでは並べられない。
export function callTimeLabel(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return sameDay ? clock : `${date.getMonth() + 1}/${date.getDate()} ${clock}`;
}

function textArg(entry: McpCallEntry, key: string): string | null {
  const value = entry.args[key];
  return typeof value === "string" && value !== "" ? value : null;
}

function numberArg(entry: McpCallEntry, key: string): number | null {
  const value = entry.args[key];
  return typeof value === "number" ? value : null;
}

export function callTitle(entry: McpCallEntry): string {
  const to = textArg(entry, "target") ?? entry.launched ?? null;
  return to === null ? entry.tool : `${entry.tool} → ${to}`;
}

function join(parts: Array<string | null>): string | null {
  const kept = parts.filter((part): part is string => part !== null && part !== "");
  return kept.length === 0 ? null : kept.join(" / ");
}

export function callDetail(entry: McpCallEntry): string | null {
  if (entry.tool === "delegate") {
    const size = numberArg(entry, "promptLength");
    return join([
      size === null ? null : `${size} 文字`,
      entry.args.reply === false ? "返却なし" : null,
    ]);
  }
  if (entry.tool === "delegate_reply") {
    const size = numberArg(entry, "bodyLength");
    return join([textArg(entry, "status"), size === null ? null : `${size} 文字`]);
  }
  if (entry.tool === "launch_agent") {
    const role = textArg(entry, "role");
    const name = textArg(entry, "name");
    return join([role ?? "ロールなし", name]);
  }
  return null;
}

export function callHead(entry: McpCallEntry): string | null {
  return textArg(entry, "promptHead") ?? textArg(entry, "bodyHead");
}

export function callResultLabel(entry: McpCallEntry): string {
  if (entry.ok) return "成功";
  return entry.code === undefined ? "失敗" : `失敗（${entry.code}）`;
}
