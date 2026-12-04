import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { e2eUsageDir } from "./fixtures/scenario";

const args = process.argv.slice(2);
if (args.join(" ") === "--version") {
  console.log("2.1.328 (Claude Code)");
  process.exit(0);
}

// 利用枠の応答は、手順の中で書き換えられるよう毎回ファイルから読む。呼び出しは 1 行ずつ記録する。
// 引数は実機の呼び出しと完全に一致したときだけ受け、変わったらここで気づけるようにする。
const USAGE_CALLS: Record<string, string> = {
  "auth status --json": "claude auth status",
  "--safe-mode -p /usage --output-format json --no-session-persistence": "claude /usage",
};
const usageCall = USAGE_CALLS[args.join(" ")];
if (usageCall !== undefined) {
  const root = process.env.HWC_E2E_ROOT;
  if (!root) process.exit(2);
  const directory = e2eUsageDir(root);
  await appendFile(join(directory, "calls.log"), `${usageCall}\n`);
  if (args[0] === "auth") {
    const status = await Bun.file(join(directory, "claude-auth.json")).text();
    console.log(status);
    // 実機の未接続は、JSON を返したまま非 0 で終わる。
    process.exit(/"loggedIn"\s*:\s*false/.test(status) ? 1 : 0);
  }
  const result = await Bun.file(join(directory, "claude-usage.txt")).text();
  console.log(JSON.stringify({ type: "result", is_error: false, num_turns: 0, result }));
  process.exit(0);
}
if (!args.includes("--print") || !args.includes("--input-format")) process.exit(2);

const models = [
  ["default", "claude-opus-5-5", "Default (recommended)"],
  ["fable", "claude-fable-5-2", "Fable 5.2"],
  ["opus", "claude-opus-5-5", "Opus 5.5"],
  ["sonnet", "claude-sonnet-5-5", "Sonnet 5.5"],
  ["haiku", "claude-haiku-5-5", "Haiku 5.5"],
].map(([value, resolvedModel, displayName]) => ({ value, resolvedModel, displayName }));

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line) as {
    type?: string;
    request_id?: string;
    request?: { subtype?: string };
  };
  if (message.type !== "control_request" || message.request?.subtype !== "list_models") {
    process.exit(2);
  }
  console.log(
    JSON.stringify({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: message.request_id,
        response: { models },
      },
    }),
  );
  break;
}
