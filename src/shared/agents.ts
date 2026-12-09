// 作成ダイアログの並び順と、BFF が受け付ける kind を 1 か所で決める。先頭が既定の選択になる
// ので、Pi は先頭に置かず末尾へ回す。エージェントの追加はこの配列に足し、クライアントのアイコン
// だけ対応させる。
// kind は Herdr の `agent.start` の kind と同じ綴りにし、変換表を持たない（`agy` は Antigravity CLI）。
export const AGENT_KINDS = ["claude", "codex", "agy", "opencode", "pi"] as const;

export type AgentKind = (typeof AGENT_KINDS)[number];

// CLI が PATH にあるか。表示の補助で、起動の可否は決めない（docs/adr/agent-launch.md）。
export type AgentInstalls = Record<AgentKind, boolean>;

// hwc が会話を読めるエージェント。
export type ChatAgentKind = "pi" | "claude" | "codex" | "opencode" | "agy";

// 設定画面にグローバルスキルを出せるエージェント。`agy` の探索先は未対応
// （docs/adr/agent-skills.md）。
export type SkillAgentKind = Exclude<ChatAgentKind, "agy">;

export type AgentModel = { provider: string; id: string; free?: true };

// 表示だけに使う解決済みの名前。キーは `modelKey`。保存する既定には含めない。
export type ModelLabels = Record<string, string>;

export function isAgentEffort(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= 128 &&
    !/\p{Cc}/u.test(value)
  );
}

export function supportsModelSelection(agent: unknown): agent is ChatAgentKind {
  return supportsChat(agent);
}

export function supportsAgentSkills(agent: unknown): agent is SkillAgentKind {
  return supportsChat(agent) && agent !== "agy";
}

// hwc が起動したときに会話を読める見込みがあるエージェント。起動直後はセッションが
// できるまで pane.chat が false のままになる。
export function supportsChat(agent: unknown): agent is ChatAgentKind {
  return (
    agent === "pi" ||
    agent === "claude" ||
    agent === "codex" ||
    agent === "opencode" ||
    agent === "agy"
  );
}

// 会話 ID を最初のターンまで報告しないエージェント。agy は最初のプロンプト、codex は最初の
// ターンでセッションができるまで報告しない（docs/adr/antigravity-integration.md、
// docs/adr/codex-integration.md）。
const LATE_SESSION_AGENTS: readonly ChatAgentKind[] = ["agy", "codex"];

// 起動した時点で会話の在り処を Herdr が報告するエージェント。報告しないエージェントは、
// 会話が読めなくても起動済みとして扱う。
export function reportsSessionOnStart(agent: unknown): boolean {
  return supportsChat(agent) && !LATE_SESSION_AGENTS.includes(agent);
}

// 起動時に、既知のフォルダ信頼確認で止まるエージェント。
export type FolderTrustAgent = "pi" | "codex" | "agy" | "claude";

export function supportsFolderTrust(agent: unknown): agent is FolderTrustAgent {
  return agent === "pi" || agent === "codex" || agent === "agy" || agent === "claude";
}

// 画面から読んだ承認（permission prompt）に答えられるエージェント。
export type PermissionAgent = "codex" | "agy";

export function supportsPermission(agent: unknown): agent is PermissionAgent {
  return agent === "codex" || agent === "agy";
}

// hwc の MCP で委譲でき、委譲ロールの提供元と launch_agent の子になれるエージェント
// （docs/adr/mcp-server.md）。
export const DELEGATION_AGENTS = ["claude", "agy", "pi"] as const;

export type DelegationAgent = (typeof DELEGATION_AGENTS)[number];

export function supportsDelegation(agent: unknown): agent is DelegationAgent {
  return typeof agent === "string" && (DELEGATION_AGENTS as readonly string[]).includes(agent);
}

// hwc の MCP を全ツール付きで差し込むエージェント。`delegate` と `launch_agent` を呼べ、結果は
// `delegate_reply` のツールで返せる。子・ロールの提供元の `DELEGATION_AGENTS` とは別に持ち、
// そちらを広げても呼び出し元は広がらない（docs/adr/mcp-server.md）。
export const MCP_CALLER_AGENTS = ["claude", "agy", "pi"] as const;

export type McpCallerAgent = (typeof MCP_CALLER_AGENTS)[number];

export function supportsMcpCaller(agent: unknown): agent is McpCallerAgent {
  return typeof agent === "string" && (MCP_CALLER_AGENTS as readonly string[]).includes(agent);
}

export function isAgentModel(value: unknown): value is AgentModel {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { provider, id } = value as Partial<AgentModel>;
  return (
    typeof provider === "string" &&
    /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(provider) &&
    typeof id === "string" &&
    /^[a-zA-Z0-9@][a-zA-Z0-9@._/:+-]{0,511}$/.test(id)
  );
}

export function modelKey(model: AgentModel): string {
  return `${model.provider}/${model.id}`;
}

// Claude Code 2.1.327 の `--model` は family のエイリアスを受け、その時点の最新モデルへ
// 解決する。hwc は版を追わず、エイリアスだけを候補にする。`fable` / `opus` / `sonnet` は
// `claude --help`、`haiku` は CLI 同梱の alias 一覧で確認した（docs/adr/claude-integration.md）。
export const CLAUDE_MODEL_ALIASES = ["fable", "opus", "sonnet", "haiku"] as const;

export function isClaudeAlias(id: string): boolean {
  return (CLAUDE_MODEL_ALIASES as readonly string[]).includes(id);
}

// エイリアスは `Opus`、`claude-opus-5-5` は `Opus 5.5` にする。版は id に含まれるので、
// リリースごとの対応表は持たない。minor を 1〜2 桁に絞るのは、`claude-opus-4-20250514` の
// 日付を minor と読まないため。読めない id（旧形式、他プロバイダーの id）はそのまま返す。
export function claudeModelName(id: string): string {
  const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const [, family, major, minor] = /^claude-([a-z]+)-(\d+)-(\d{1,2})(?:-\d{8})?$/.exec(id) ?? [];
  if (family !== undefined) return `${capitalize(family)} ${major}.${minor}`;
  return isClaudeAlias(id) ? capitalize(id) : id;
}

// エージェント名と並べて出すときの名前。Claude と Codex / OpenCode は provider が選んだエージェントと
// 同じで、並べると「Codex  openai/gpt-6.1-sol」のように自分を二重に名乗るので、provider を出さない
// （Claude は表示名だけで、エイリアスは `Opus` のように社名を冠さない。他はモデル id だけ）。
// Pi だけは `opencode-go/…` のように provider が選択の一部なので残す。
export function modelLabel(
  agent: ChatAgentKind,
  model: AgentModel,
  labels: ModelLabels | null = null,
): string {
  if (agent === "claude") {
    const label = labels?.[modelKey(model)];
    if (label !== undefined && label !== "") return label;
    return claudeModelName(model.id);
  }
  return agent === "pi" ? modelKey(model) : model.id;
}

export const AGENT_LABELS: Record<AgentKind, string> = {
  pi: "Pi",
  claude: "Claude",
  codex: "Codex",
  opencode: "OpenCode",
  agy: "Antigravity",
};

export const MCP_CALLER_LABELS = MCP_CALLER_AGENTS.map((agent) => AGENT_LABELS[agent]).join(" / ");

export function isAgentKind(value: unknown): value is AgentKind {
  return typeof value === "string" && (AGENT_KINDS as readonly string[]).includes(value);
}
