import type { AgentModel } from "./agents";
import { ROLE_PROVIDERS, type RoleProvider } from "./delegate-roles";
import { asRecord, nonEmptyText } from "./json";

// Claude Code も Pi も、hwc の MCP のツールをこの名前で記録する（2.1.336 と 1.8.0 で確認）。
export const LAUNCH_AGENT_TOOL = "mcp__hwc__launch_agent";

export type LaunchNotice =
  | {
      launched: true;
      agent: RoleProvider;
      // null はロールを使わない起動。requested はそのとき求めた名前で、指定が無ければ null。
      role: string | null;
      requested: string | null;
      // null は CLI の既定。
      model: AgentModel | null;
      effort: string | null;
      // 接続先の名前。指定なしの起動には無い。
      endpoint?: string;
    }
  | { launched: false; code: string; message: string };

// role の無い起動結果は受けない。ロールを持つ前の記録を、ロールなしの起動と取り違えないため。
export function toLaunchNotice(value: unknown): LaunchNotice | null {
  const record = asRecord(value);
  if (record === null) return null;
  if (record.launched === false) {
    const code = nonEmptyText(record.code);
    const message = nonEmptyText(record.message);
    return code === null || message === null ? null : { launched: false, code, message };
  }
  const agent = ROLE_PROVIDERS.find((provider) => provider === record.agent);
  const role = nonEmptyText(record.role);
  if (record.launched !== true || agent === undefined) return null;
  if (role === null && record.role !== null) return null;
  const model = asRecord(record.model);
  const provider = nonEmptyText(model?.provider);
  const id = nonEmptyText(model?.id);
  const endpoint = nonEmptyText(record.endpoint);
  return {
    launched: true,
    agent,
    role,
    requested: nonEmptyText(record.requested),
    model: provider === null || id === null ? null : { provider, id },
    effort: nonEmptyText(record.effort),
    ...(endpoint === null ? {} : { endpoint }),
  };
}

export function parseLaunchResult(text: string): LaunchNotice | null {
  try {
    return toLaunchNotice(JSON.parse(text));
  } catch {
    return null;
  }
}
