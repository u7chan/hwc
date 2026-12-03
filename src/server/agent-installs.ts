import { AGENT_KINDS, type AgentInstalls } from "../shared/agents";

export type AgentInstallReader = () => AgentInstalls;

// Bun.which は起動時の PATH を固めて見る。E2E が実行時に差し替える PATH を見るよう、
// 呼ぶたびに明示する。CLI は実行しない（`--version` は遅く、副作用のある CLI もある）。
function whichOnPath(command: string): string | null {
  return Bun.which(command, { PATH: process.env.PATH ?? "" });
}

// kind は Herdr の `agent.start` が実行するファイル名と同じ綴り（docs/adr/agent-launch.md）。
export function createAgentInstallReader(
  which: (command: string) => string | null = whichOnPath,
): AgentInstallReader {
  return () =>
    Object.fromEntries(AGENT_KINDS.map((kind) => [kind, which(kind) !== null])) as AgentInstalls;
}
