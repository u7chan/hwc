import { herdrNoteText } from "./herdr-note";
import { tomlBasicString } from "./toml-string";

// Herdr がペインのシェルへ打つ 1 行は、約 4 KB を超えると、起動は成功と返りながら切れる
// （docs/adr/agent-launch.md）。余裕を残して、これを上限にする。
export const MAX_AGENT_LINE_BYTES = 3_800;

// 引数ごとに、区切りと引用符の分を足す。単一引用符は `'\''` になるので、1 つにつき 3 バイト増える。
// Herdr は安全な引数を引用しないので、その分だけ多めに数える（切れる側には外れない）。
export function agentLineBytes(command: string, args: readonly string[]): number {
  const encoder = new TextEncoder();
  const quoted = args.reduce(
    (sum, arg) =>
      sum + encoder.encode(arg).length + 3 + 3 * [...arg].filter((c) => c === "'").length,
    0,
  );
  return encoder.encode(command).length + quoted;
}

export function codexModelArgs(model: { id: string }, effort: string | null): string[] {
  return [
    "--model",
    model.id,
    ...(effort === null ? [] : ["--config", `model_reasoning_effort=${JSON.stringify(effort)}`]),
  ];
}

export type CodexArgs = {
  // 差し込む MCP の `--config`。スイッチが無効なら空。
  reply: readonly string[];
  autoReview: boolean;
  // モデルや effort など、呼び出し側が足す引数。
  extra: readonly string[];
  // 委譲ロールの指示。ノートの前に連結して、同じ `developer_instructions` に載せる。
  role: string | null;
};

// 共有デーモンのフックは別ペインの環境を引き継ぎ、会話 ID を誤ったペインに報告する。更新の確認は
// 起動を止めたままになり、hwc の端末出力からは答えられない。ファイルで渡す `model_instructions_file`
// は Codex の既定の指示を置き換えるので、`developer_instructions`（既定に足される）に載せる。
export function codexArgs({ reply, autoReview, extra, role }: CodexArgs): string[] {
  return [
    "--no-daemon",
    "--config",
    "check_for_update_on_startup=false",
    "--config",
    `developer_instructions=${tomlBasicString(herdrNoteText(role, false))}`,
    ...reply,
    // 承認要求を別のレビュアーが判定する。作業ディレクトリの外やネットワークは引き続き制限され、
    // 危険なものは拒否される（docs/adr/codex-integration.md）。
    ...(autoReview ? ["--approve-for-me"] : []),
    ...extra,
  ];
}
