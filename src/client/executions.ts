import type { ChatExecution } from "../server/chat/contract";

// 会話の並びに差し込む実行の塊。連続する実行は 1 つの折りたたみにまとめる。
// 並びはメッセージの id を目印にするので、時刻では並べ替えない（CLI の時刻は前後する）。
export type ExecutionGroup = {
  // 開閉の記憶と再描画の識別に使う。中身が同じ塊なら並びが変わっても同じ値。
  key: string;
  // この塊の直前に来るメッセージの id。null は会話の先頭。
  afterId: string | null;
  executions: readonly ChatExecution[];
  // 上限で古い側の実行を落としたとき、最も古い塊だけ true。件数は直近の分しかない。
  truncated: boolean;
};

export function executionGroups(
  executions: readonly ChatExecution[],
  truncated: boolean,
): readonly ExecutionGroup[] {
  const groups: ExecutionGroup[] = [];
  for (const execution of executions) {
    const last = groups.at(-1);
    if (last !== undefined && last.afterId === execution.afterId) {
      groups[groups.length - 1] = {
        ...last,
        executions: [...last.executions, execution],
      };
      continue;
    }
    groups.push({
      key: `exec:${execution.id}`,
      afterId: execution.afterId,
      executions: [execution],
      truncated: truncated && groups.length === 0,
    });
  }
  return groups;
}

// Codex の commandExecution は、ツール名ではなく「実行 N 件」と読ませる。
export const COMMAND_TOOL = "command";

export type ExecutionTally = {
  // ツール名ごとの件数。最初に現れた順。
  counts: string;
  declined: number;
  failed: number;
};

// 失敗と拒否は畳んだままでも数える。開かないと分からないと、自動で走らせた作業の
// 後始末ができない。件数の文字列とは分けて返し、描く側が省略されない欄に置く。
export function executionTally(group: ExecutionGroup): ExecutionTally {
  const perTool = new Map<string, number>();
  let failed = 0;
  let declined = 0;
  for (const execution of group.executions) {
    perTool.set(execution.tool, (perTool.get(execution.tool) ?? 0) + 1);
    if (execution.status === "declined") declined += 1;
    else if (execution.status === "failed" || (execution.exitCode ?? 0) !== 0) failed += 1;
  }
  const counts = [...perTool].map(([tool, count]) =>
    tool === COMMAND_TOOL ? `実行 ${count} 件` : `${tool} ×${count}`,
  );
  // 落としたときは、件数が「ここにある分」だと頭で読ませる。件数の欄は末尾から省略されるので、
  // 後ろに足す印は狭い幅で切れる。
  const prefix = group.truncated ? "直近 " : "";
  return { counts: prefix + counts.join(" · "), declined, failed };
}

export type ExecutionStatusTone = "ok" | "failed" | "declined" | "running" | "unknown";

// 知らない状態を「完了」に落とさない。BFF は状態の無い item に "unknown" を入れるので、
// それを完了として出すと、実行できたかどうかを読み違える。
export function executionStatusTone(execution: ChatExecution): ExecutionStatusTone {
  if (execution.status === "declined") return "declined";
  if (execution.status === "inProgress") return "running";
  // CLI は completed でも 0 以外の終了コードを書く。状態と終了コードの両方で決める。
  if (execution.status === "completed") return (execution.exitCode ?? 0) === 0 ? "ok" : "failed";
  if (execution.status === "failed") return "failed";
  return "unknown";
}

// CLI が書いた状態を、そのまま読める語にする。知らない値は落とさず出す。
export function executionStatusLabel(execution: ChatExecution): string {
  switch (executionStatusTone(execution)) {
    case "declined":
      return "拒否";
    case "running":
      return "実行中";
    case "failed":
      return execution.exitCode === null ? "失敗" : `失敗 ${execution.exitCode}`;
    case "unknown":
      return "不明";
    default:
      return "完了";
  }
}
