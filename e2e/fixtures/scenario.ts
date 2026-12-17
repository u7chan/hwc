import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HerdrSnapshot } from "../../src/server/herdr/contract";
import {
  delegateReplyText,
  delegateText,
  TOOL_REPLY_GUIDE,
} from "../../src/shared/delegate-message";
import { LAUNCH_AGENT_TOOL } from "../../src/shared/launch-notice";
import { AGY_ASK_QUESTIONS, AGY_ASK_START, renderAgyAsk } from "./agy-question";
import { AGY_PERMISSION_SCREEN, AGY_PERMISSION_SESSION } from "./agy-permission";
import { CODEX_PERMISSION_SCREEN, CODEX_PERMISSION_THREAD } from "./codex-permission";
import {
  AGY_TRUST_SCREEN,
  CLAUDE_TRUST_SCREEN,
  FOLDER_TRUST_SCREEN,
  PI_TRUST_SCREEN,
} from "./folder-trust";

export type Scenario = {
  snapshot: HerdrSnapshot;
  outputs: Record<string, string>;
  // ペインで動いている前景コマンド。指定の無いシェルはプロンプトで待っている。
  // listen が true のコマンドは、架空 Herdr が実プロセスとして待ち受けさせる。
  foreground: Record<string, { cmdline: string; listen: boolean }>;
};

export type CodexFixture = {
  thread: { id: string; model: string; reasoningEffort: string };
  turns: { id: string; startedAt: number; items: Record<string, unknown>[] }[];
};

export async function writeCodexThread(
  root: string,
  id: string,
  model: string,
  turns: CodexFixture["turns"] = [],
  reasoningEffort = "high",
) {
  const directory = join(root, "codex", "threads");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, `${id}.json`),
    JSON.stringify({
      thread: { id, model, reasoningEffort },
      turns,
    } satisfies CodexFixture),
  );
}

// Antigravity の会話は、架空の HWC_AGY_HOME 配下の brain/<会話 ID>/.system_generated/logs/
// transcript.jsonl に置く。ツールの呼び出しと結果の行も入れ、会話に出ないことを確かめる。
export const AGY_CHAT_SESSION = "7c1e5a90-3b2d-4f68-a4c7-9e0d8b6f2a13";

// 生成中の画面だけが伸び、確定した応答は最後に thread へ書かれるペイン。
export const CODEX_LIVE_SESSION = "thread_live";

export const agyRequest = (text: string) =>
  `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-01-01T09:00:00+09:00.\n</ADDITIONAL_METADATA>`;

// BFF の状態ディレクトリ。fixture の根と重なると、BFF が状態ディレクトリ配下を配らないため
// チェックアウトのプレビューまで出なくなる。根の下の別ディレクトリに分ける。
export function e2eStateDir(root: string): string {
  return join(root, "state");
}

// 利用枠の応答と呼び出しの記録。偽の CLI が毎回ここから読むので、手順の中で書き換えられる。
export function e2eUsageDir(root: string): string {
  return join(root, "usage");
}

// 架空の OpenCode の opencode.db に置くキー。架空サービスが、この値の素の Authorization だけを通す。
export const E2E_OPENCODE_GO_KEY = "e2e-only-opencode-go-key";

// 実機の `/usage` の日時の書式。年は、リセットが翌年に落ちるときだけ付く。取得は TZ=UTC で起動する。
function claudeResetText(at: number, now: number): string {
  const date = new Date(at);
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const hour = date.getUTCHours() % 12 || 12;
  const minutes = date.getUTCMinutes();
  const clock = `${hour}${minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`}${date.getUTCHours() < 12 ? "am" : "pm"}`;
  const year =
    date.getUTCFullYear() === new Date(now).getUTCFullYear() ? "" : `${date.getUTCFullYear()}, `;
  return `${month} ${date.getUTCDate()}, ${year}${clock} (UTC)`;
}

// 実機の reset_time は秒までの UTC の ISO 8601。
function agyBucket(id: string, window: "5h" | "weekly", remaining: number, resetsAt: number) {
  return {
    id,
    name: `Demo ${id}`,
    description: "Demo bucket",
    window,
    remaining_fraction: remaining,
    reset_time: new Date(resetsAt).toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

function opencodeGoWindow(percent: number, resetsAt: number) {
  return { status: "ok", percent, resetsAt: new Date(resetsAt).toISOString() };
}

// 偽の CLI の起動ラッパー。fixture の根をここで渡し、BFF が子プロセスの環境変数を絞っても、
// 偽の CLI が応答のファイルを見つけられるようにする。cwd が空でも動くよう、絶対パスで指す。
async function writeWrapper(root: string, command: string, script: string) {
  const quoted = `'${root.replaceAll("'", "'\\''")}'`;
  await writeFile(
    join(root, "bin", command),
    `#!/bin/sh\nHWC_E2E_ROOT=${quoted}\nexport HWC_E2E_ROOT\nexec "${process.execPath}" "${fileURLToPath(new URL(`../${script}`, import.meta.url))}" "$@"\n`,
    { mode: 0o700 },
  );
}

export function agyTranscriptPath(root: string, id: string): string {
  return join(root, "agy", "brain", id, ".system_generated", "logs", "transcript.jsonl");
}

export async function writeAgyTranscript(root: string, id = AGY_CHAT_SESSION) {
  const path = agyTranscriptPath(root, id);
  await mkdir(dirname(path), { recursive: true });
  const base = { status: "DONE", created_at: "2026-01-01T00:00:00Z" } as const;
  const planner = { ...base, source: "MODEL", type: "PLANNER_RESPONSE", model: "beam-small-high" };
  const rows = [
    {
      ...base,
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: agyRequest("空の状態のメッセージを確認して、短く教えてください。"),
    },
    {
      ...planner,
      step_index: 1,
      tool_calls: [{ name: "read_file", args: { Path: "src/empty-state.ts" } }],
    },
    { ...base, step_index: 2, source: "MODEL", type: "GENERIC", content: "tool output" },
    {
      ...planner,
      step_index: 3,
      content:
        '確認しました。\n\n- 見出し: `まだありません。`\n- 補足: 1 行だけ\n\n```ts\nconst empty = "まだありません。";\n```',
    },
    {
      ...base,
      step_index: 4,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: agyRequest("ありがとう。英語の文言も教えてください。"),
    },
    { ...planner, step_index: 5, content: "Nothing here yet." },
  ];
  await writeFile(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

// 質問を出して答えを待っている Antigravity。transcript の末尾は ask_question の呼び出しで、
// 答えると架空 Herdr が結果の行を追記する（e2e/fake-herdr/agy.ts）。
export const AGY_ASK_SESSION = "9b4d2f61-5a3c-4e87-b1d0-6c8e7f2a4d35";

// 架空の OpenCode サービスが、質問の form を保留したまま持つセッション（e2e/fake-opencode.ts）。
export const OPENCODE_ASK_SESSION = "ses_e2e_ask";

// 実機（OpenCode 2.5.1）の質問ダイアログの描画。BFF はこの画面を読まず、サービスの form から
// 待ちを知る（docs/adr/opencode-integration.md）。端末出力へ倒れたときに見える画面として置く。
const OPENCODE_ASK_SCREEN = [
  "  ┃  Questions",
  "  ┃",
  "  ┃  進め方  確認する観点  Submit",
  "  ┃",
  "  ┃  どの方針で進めますか?",
  "  ┃",
  "  ┃  1. 最小の変更 (推奨)",
  "  ┃     今ある画面に手を入れるだけにする",
  "  ┃  2. 全体を見直す",
  "  ┃     構成から組み直す",
  "  ┃  3. 後で決める",
  "  ┃  4. Type your own answer",
  "  ┃",
  "  ┃  ⇆ tab  ↑↓ select  enter confirm  esc dismiss",
].join("\n");
// 答えたときに追記する行の step_index。質問は 1 なので、結果はその次。
export const AGY_ASK_RESULT_STEP = 2;

export function agyAskTranscriptPath(root: string): string {
  return agyTranscriptPath(root, AGY_ASK_SESSION);
}

export async function writeAgyAskTranscript(root: string) {
  const path = agyAskTranscriptPath(root);
  await mkdir(dirname(path), { recursive: true });
  const base = { status: "DONE", created_at: "2026-01-01T00:00:00Z" } as const;
  const rows = [
    {
      ...base,
      step_index: 0,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: agyRequest("方針と確認したい観点を、質問して決めてください。"),
    },
    {
      ...base,
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      model: "beam-small-high",
      tool_calls: [
        { name: "ask_question", args: { questions: JSON.stringify(AGY_ASK_QUESTIONS) } },
      ],
    },
  ];
  await writeFile(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
}

// Claude の transcript は、架空の CLAUDE_CONFIG_DIR 配下の projects/<cwd のエンコード>/
// <session uuid>.jsonl に置く。プロジェクト名は内部形式なので、好きな名前でよい。
const CLAUDE_PROJECT = "-home-dev-work-acme-dashboard-docs";
// 架空の Claude の transcript の置き場。会話を後から追記する fake が同じ場所を使う。
export function claudeTranscriptPath(root: string, sessionId: string): string {
  return join(root, "claude", "projects", CLAUDE_PROJECT, `${sessionId}.jsonl`);
}

export const CLAUDE_CHAT_SESSION = "3f1c0a52-9d4e-4b8a-8c21-5e7d6f0b1a2c";
export const CLAUDE_PENDING_SESSION = "b7d2e4c1-0a95-4f3e-9c68-2d1b3a4c5e6f";
// 起動直後の Claude。セッションは報告されているが、最初の送信まで transcript が無い。
export const CLAUDE_START_SESSION = "6a0e2f84-3b17-4d5c-a9e1-7c8d9b0f1e23";
// 起動直後の画面。起動バナーと入力欄の例が、端末出力としてそのまま出ることを確かめる。
const CLAUDE_START_SCREEN = `
 ▐▛███▜▌  Claude Code v0.0.0
▝▜█████▛▘ Demo model · Demo plan
  ▘▘ ▝▝   ~/work/acme-dashboard/scratch

────────────────────────────────────────
❯ Try "edit app.css to…"
────────────────────────────────────────
  ⏵⏵ auto mode on (shift+tab to cycle)
`;
// 起動直後と `/new` の直後の Codex。起動アニメーション（点字）と入力欄の例が、端末出力として
// そのまま出ることを確かめる。
export const CODEX_START_SCREEN = `
⠁⠂⠄⡀  ⠁⠂⠄⡀  ⠁⠂⠄⡀
⣿⣿⣿⡇  ⣿⣿⣿⡇  ⣿⣿⣿⡇
⠈⠙⠛⠃  ⠈⠙⠛⠃  ⠈⠙⠛⠃

› Ask Codex to do anything

  demo-model max · ~/work/acme-dashboard/scratch
  ← for agents · ? for shortcuts
`;
// 段階の判定に必要な版（docs/adr/claude-integration.md）。実物と同じく、すべての entry が版を持つ。
export const CLAUDE_VERSION = "2.1.328";

type ClaudeEntry = Record<string, unknown>;

// 実機の message.usage のうち、1h キャッシュの判定に使う項目だけ。
export function oneHourCache(tokens: number) {
  return {
    cache_creation_input_tokens: tokens,
    cache_read_input_tokens: 0,
    cache_creation: {
      ephemeral_1h_input_tokens: tokens,
      ephemeral_5m_input_tokens: 0,
    },
  };
}

// 1 つの API メッセージを block ごとに複数の entry へ分けて書く形を、実物に寄せて作る。
// user の文字列は本文、配列は tool_result、attachment / system は parentUuid を辿るためだけに通す。
function claudeEntries(
  build: (add: {
    user: (content: unknown, extra?: ClaudeEntry) => void;
    assistant: (messageId: string, blocks: unknown[], extra?: ClaudeEntry) => void;
    // uuid を持たない api-request の行。parentUuid は直前の entry のまま。
    request: (id: string, at: string) => void;
    // 圧縮の境界と、その子の要約。実機と同じく、境界は parentUuid を持たない。
    compact: (preTokens: number, summary: string) => void;
    other: (entry: ClaudeEntry) => void;
  }) => void,
): ClaudeEntry[] {
  const started = Date.parse("2026-01-01T10:00:00.000Z");
  const entries: ClaudeEntry[] = [];
  let parentUuid: string | null = null;
  let count = 0;

  const next = () => {
    count += 1;
    return {
      uuid: `claude-${count}`,
      parentUuid,
      timestamp: new Date(started + count * 1_000).toISOString(),
      version: CLAUDE_VERSION,
      isSidechain: false,
    };
  };

  const push = (entry: ClaudeEntry) => {
    entries.push(entry);
    parentUuid = typeof entry.uuid === "string" ? entry.uuid : parentUuid;
  };

  build({
    user(content, extra = {}) {
      push({ ...next(), type: "user", message: { role: "user", content }, ...extra });
    },
    compact(preTokens, summary) {
      const previous = parentUuid;
      push({
        ...next(),
        type: "system",
        subtype: "compact_boundary",
        parentUuid: null,
        logicalParentUuid: previous,
        compactMetadata: { trigger: "auto", preTokens },
      });
      push({
        ...next(),
        type: "user",
        isCompactSummary: true,
        message: { role: "user", content: summary },
      });
    },
    assistant(messageId, blocks, extra = {}) {
      push({
        ...next(),
        type: "assistant",
        message: { id: messageId, role: "assistant", model: "claude-sonnet-5-5", content: blocks },
        perTurnEffort: "xhigh",
        ...extra,
      });
    },
    request(id, at) {
      push({
        type: "api-request",
        id,
        querySource: "repl_main_thread",
        timestamp: at,
        version: CLAUDE_VERSION,
      });
    },
    other(entry) {
      push({ ...next(), ...entry });
    },
  });
  return entries;
}

function claudeChatTranscript(): ClaudeEntry[] {
  return claudeEntries(({ user, assistant, request, other, compact }) => {
    // 500 件の上限を超える長い履歴。先頭が truncated になり、末尾だけが Web に出る。
    for (let index = 1; index <= 248; index += 1) {
      user(`確認 ${index} の結果をまとめてください。`);
      assistant(`msg-history-${index}`, [
        { type: "text", text: `確認 ${index} は問題ありませんでした。` },
      ]);
    }

    user("クイックスタートの手順を、今のコマンドに合わせて見直してください。");
    assistant("msg-review-1", [{ type: "thinking", thinking: "手順の差分を確認しています。" }]);
    assistant("msg-review-1", [
      {
        type: "text",
        text: "見直す点は 2 つです。\n\n- セットアップのコマンドが古い\n- スクリーンショットの alt が空",
      },
    ]);
    assistant("msg-review-1", [
      { type: "tool_use", id: "tool-1", name: "Read", input: { file_path: "docs/quickstart.md" } },
    ]);
    // tool_result だけの user はメッセージにしない。
    user([{ type: "tool_result", tool_use_id: "tool-1", content: "# Quickstart" }]);
    other({ type: "attachment", attachment: { type: "environment", content: "internal" } });
    // isMeta の user は会話にしない。
    user("画面に出さない記録", { isMeta: true });
    other({ type: "system", subtype: "turn_duration", durationMs: 1200 });
    // 同じ message.id の text をファイル順に連結する。間の tool_result は行にしない。
    assistant("msg-review-2", [{ type: "text", text: "まず `bun install` を実行してください。" }]);
    assistant("msg-review-2", [
      { type: "tool_use", id: "tool-2", name: "Read", input: { file_path: "README.md" } },
    ]);
    user([{ type: "tool_result", tool_use_id: "tool-2", content: "# acme-dashboard" }]);
    assistant("msg-review-2", [
      { type: "text", text: "\n\nそのあと `bun run dev` で起動します。" },
    ]);
    // TUI のダイアログで答えた質問。tool_result が答えを持ち、hwc は質問と回答に合成する。
    assistant("msg-review-ask", [
      {
        type: "tool_use",
        id: "ask-tool-1",
        name: "AskUserQuestion",
        input: {
          questions: [
            {
              question: "どちらから直しますか？",
              header: "順序",
              multiSelect: false,
              options: [
                { label: "セットアップ", description: "手順の目的を先に出す" },
                { label: "スクリーンショット", description: "alt を足す" },
              ],
            },
          ],
        },
      },
    ]);
    user(
      [
        {
          type: "tool_result",
          tool_use_id: "ask-tool-1",
          content: 'Your questions have been answered: "どちらから直しますか？"="セットアップ".',
        },
      ],
      {
        toolUseResult: {
          questions: [],
          answers: { "どちらから直しますか？": "セットアップ" },
          annotations: {},
        },
      },
    );
    // 実機と同じく、貼り付けた入力は Claude Code が `<pasted_content>` で包んで書く。
    // hwc はこの包みを外し、中の添付の注記を名前のチップにする（docs/adr/claude-integration.md）。
    user(
      [
        "",
        '<pasted_content id="a0e1">',
        "その 2 点でお願いします。",
        "",
        "<attached_files>",
        "- /tmp/hwc-e2e/attachments/w2:p2/quickstart-review.pdf",
        "</attached_files>",
        '</pasted_content id="a0e1">',
        "",
      ].join("\n"),
    );
    // 名前を取り出せない注記は、ブロックごと落として本文だけを残す。
    user(
      [
        "この行は注記の書式が崩れています。",
        "",
        "<attached_files>",
        "- /home/dev/private/.env",
        "</attached_files>",
      ].join("\n"),
    );
    assistant("msg-review-3", [
      { type: "text", text: "2 点を反映しました。手順の差分は次のとおりです。" },
    ]);
    // 背景タスクの完了通知。CLI が user の行として書くが、発話ではなく畳んだ通知の行になる。
    // id と出力ファイルのパスは画面へ出さない（docs/adr/claude-integration.md）。
    user(
      [
        "<task-notification>",
        "<task-id>b3k9x2m1q</task-id>",
        "<tool-use-id>toolu_01ExampleToolUseId</tool-use-id>",
        "<output-file>/tmp/hwc-e2e/tasks/b3k9x2m1q.output</output-file>",
        "<status>completed</status>",
        '<summary>Background command "Build the docs site" completed (exit code 0)</summary>',
        "</task-notification>",
      ].join("\n"),
      { origin: { kind: "task-notification" } },
    );
    user(
      [
        "<task-notification>",
        "<task-id>m7p4w8n2c</task-id>",
        "<tool-use-id>toolu_01ExampleMonitorId</tool-use-id>",
        "<output-file>/tmp/hwc-e2e/tasks/m7p4w8n2c.output</output-file>",
        "<status>failed</status>",
        '<summary>Monitor "Watch the docs build" stream ended</summary>',
        "<event>build started\nwarn: 2 links could not be checked\nexit=1</event>",
        "</task-notification>",
      ].join("\n"),
      { origin: { kind: "task-notification" } },
    );
    // `!` で打ったシェル。入力と出力は別々の user の行で、どちらも発話ではなくシェルの行になる。
    // stdout・stderr だけ・出力なしの 3 通りを置く。
    user("<bash-input> git status --short</bash-input>");
    user(
      "<bash-stdout> M docs/quickstart.md\n M docs/setup.md\n?? notes/todo.txt</bash-stdout><bash-stderr></bash-stderr>",
    );
    user("<bash-input> bun run /tmp/example/probe.ts</bash-input>");
    user(
      '<bash-stdout></bash-stdout><bash-stderr>error: Module not found "/tmp/example/probe.ts"\n</bash-stderr>',
    );
    user("<bash-input> true</bash-input>");
    user("<bash-stdout></bash-stdout><bash-stderr></bash-stderr>");
    // hwc の MCP で別のエージェントを起動した結果。ロールでの起動、ロールなしの起動、失敗の 3 行。
    const launch = (id: string, input: Record<string, string>, result: Record<string, unknown>) => {
      assistant(`msg-${id}`, [{ type: "tool_use", id, name: LAUNCH_AGENT_TOOL, input }]);
      user([
        {
          type: "tool_result",
          tool_use_id: id,
          content: [{ type: "text", text: JSON.stringify(result) }],
        },
      ]);
    };
    launch(
      "launch-1",
      { role: "レビュー" },
      {
        launched: true,
        target: "w1:p3",
        agent: "claude",
        role: "レビュー",
        model: { provider: "claude", id: "opus" },
        effort: "high",
      },
    );
    launch(
      "launch-2",
      { role: "設計" },
      {
        launched: true,
        target: "w2:p1",
        agent: "claude",
        role: null,
        model: null,
        effort: null,
        requested: "設計",
      },
    );
    launch(
      "launch-3",
      {},
      {
        launched: false,
        code: "rejected",
        message: "Herdr が受け付けませんでした（invalid_request）。作っていません。",
      },
    );
    // 別のペインのエージェントから hwc の MCP で届いた依頼と返却。実物と同じ前置きを、hwc が
    // 組み立てる関数で作る（docs/adr/mcp-server.md）。送り元は、同じスペースの writer（w2:p1）、
    // 別のスペースの review（w1:p3）と frontend（w1:p1）、閉じたあとで状態に無いペイン（w9:p9）。
    user(
      delegateText(
        "w2:p1",
        [
          "docs/quickstart.md の手順 3 を、実際に実行した結果に合わせて直してください。",
          "",
          "- コマンドは bun に揃える",
          "- スクリーンショットには alt を付ける",
          "- 手順の冒頭に、目的を 1 行で書く",
          "",
          "終わったら、変えた箇所を 3 行以内でまとめて返してください。",
        ].join("\n"),
        TOOL_REPLY_GUIDE,
      ),
    );
    user(
      delegateReplyText(
        "w1:p3",
        "completed",
        "手順 3 を直しました。変えたのはコマンドと alt の 2 か所です。",
      ),
    );
    user(
      delegateReplyText(
        "w1:p1",
        "blocked",
        "手順 3 のコマンドを実行できませんでした。\nこのペインにはリポジトリへの書き込み権限がありません。",
      ),
    );
    user(delegateReplyText("w9:p9", "completed", "確認しました。問題ありません。"));
    // ツール呼び出しの塊（docs/adr/chat-tool-calls.md）。本文の無い tool_use だけのターンが続き、
    // 塊は直前の user の行の後ろに出る。Read 2 件と Grep 1 件が 1 つの塊になる。
    user("関連するファイルを調べて、手順 3 を直してください。");
    const tool = (messageId: string, id: string, name: string, input: unknown) =>
      assistant(messageId, [{ type: "tool_use", id, name, input }]);
    const done = (id: string, isError = false) =>
      user([
        {
          type: "tool_result",
          tool_use_id: id,
          content: isError ? "exit 1" : "ok",
          ...(isError ? { is_error: true } : {}),
        },
      ]);
    tool("msg-tools-1", "tools-read-1", "Read", { file_path: "docs/quickstart.md" });
    done("tools-read-1");
    tool("msg-tools-2", "tools-read-2", "Read", { file_path: "docs/setup.md" });
    done("tools-read-2");
    tool("msg-tools-3", "tools-grep-1", "Grep", { pattern: "bun run", path: "docs" });
    done("tools-grep-1");
    assistant("msg-tools-4", [{ type: "text", text: "手順 3 のコマンドを確認します。" }]);
    // 失敗、本文を運ぶ引数（Edit の old_string・new_string）、MCP の畳み（hwc: delegate）、
    // 結果がまだ無い呼び出し（出ない）を 1 つの塊に置く。
    tool("msg-tools-5", "tools-bash-1", "Bash", {
      command: "bun run lint docs",
      description: "ドキュメントを検査する",
    });
    done("tools-bash-1", true);
    tool("msg-tools-6", "tools-edit-1", "Edit", {
      file_path: "docs/quickstart.md",
      old_string: "npm run dev",
      new_string: "bun run dev",
    });
    done("tools-edit-1");
    tool("msg-tools-7", "tools-delegate-1", "mcp__hwc__delegate", {
      target: "w1:p3",
      message: "手順 3 の変更をレビューしてください。",
    });
    done("tools-delegate-1");
    tool("msg-tools-8", "tools-open-1", "Read", { file_path: "docs/never-finished.md" });
    // サブエージェントの内部。会話にもツール呼び出しにも出ない。
    tool("msg-tools-9", "tools-task-1", "Task", { description: "リンク切れを調べる" });
    assistant(
      "msg-side-1",
      [{ type: "tool_use", id: "side-bash-1", name: "Bash", input: { command: "echo side" } }],
      { isSidechain: true },
    );
    user([{ type: "tool_result", tool_use_id: "side-bash-1", content: "side" }], {
      isSidechain: true,
    });
    done("tools-task-1");
    assistant("msg-tools-10", [{ type: "text", text: "手順 3 を直しました。" }]);
    // ここで 1 回圧縮している。区切りの後ろは、キャッシュを確かめる最後の 1 往復だけになる。
    // 要約の前置きは実物と同じ形にして、hwc が落とすことを目で確かめられるようにする。
    compact(
      412_000,
      [
        "This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.",
        "",
        "<system-reminder>",
        "<tools-used-before-summary>Read</tools-used-before-summary>",
        "</system-reminder>",
        "Summary:",
        "1. クイックスタートの手順を見直している。",
        "2. 依頼は「セットアップ」から直すこと。",
      ].join("\n"),
    );
    // 1h キャッシュの残り時間を確かめるための、直近の完了応答（[E2E](../e2e.md)）。
    // 要求は 5 分前に送った形にして、開いたときにおよそ 55 分から始まるようにする。
    request("api-quickstart-cache", new Date(Date.now() - 5 * 60_000).toISOString());
    assistant("msg-review-4", [{ type: "text", text: "キャッシュの残り時間を確認しました。" }], {
      requestRef: "api-quickstart-cache",
      timestamp: new Date().toISOString(),
      message: {
        id: "msg-review-4",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [{ type: "text", text: "キャッシュの残り時間を確認しました。" }],
        stop_reason: "end_turn",
        usage: oneHourCache(24_000),
      },
    });
  });
}

// blocked のままのペイン。実機の Claude Code は、質問の待ちの間は assistant の tool_use を
// transcript に書かず、閉じたときに tool_result と一緒に書く。待ちは hook の sidecar が教える
// ので、transcript は待ちに入る前の会話で終わらせ、質問は claudePendingSidecar に置く。
function claudePendingTranscript(): ClaudeEntry[] {
  return claudeEntries(({ user, assistant }) => {
    user("docs/quickstart.md の手順を確認してください。");
    assistant("msg-pending-1", [{ type: "text", text: "見出しと直す範囲を選んでください。" }]);
    // 解決済みの tool_use はカードにしない。
    assistant("msg-pending-1", [
      {
        type: "tool_use",
        id: "pending-tool-1",
        name: "Read",
        input: { file_path: "docs/quickstart.md" },
      },
    ]);
    user([{ type: "tool_result", tool_use_id: "pending-tool-1", content: "# Quickstart" }]);
  });
}

// hook が Claude の状態ディレクトリ配下へ書く、応答待ちの 1 件（docs/adr/claude-integration.md）。
function claudePendingSidecar(): Record<string, unknown> {
  return {
    v: 1,
    sessionId: CLAUDE_PENDING_SESSION,
    at: Date.now(),
    toolUseId: "pending-tool-2",
    tool: "AskUserQuestion",
    pending: {
      kind: "question",
      toolUseId: "pending-tool-2",
      tool: "AskUserQuestion",
      questions: [
        {
          question: "見出しはどれにしますか？",
          header: "見出し",
          multiSelect: false,
          options: [
            { label: "クイックスタート", description: "今の見出しを残す" },
            { label: "セットアップ", description: "手順の目的を先に出す" },
          ],
        },
        {
          question: "直す範囲は？",
          header: "範囲",
          multiSelect: true,
          options: [
            { label: "コマンド", description: "bun に揃える" },
            { label: "スクリーンショット", description: "alt を足す" },
          ],
        },
      ],
    },
  };
}

// sidecar と live は BFF の状態ディレクトリ（HWC_STATE_DIR）配下。transcript の root とは違う。
async function writeClaudePendingSidecar(root: string) {
  const directory = join(e2eStateDir(root), "claude", "pending");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, `${CLAUDE_PENDING_SESSION}.json`),
    JSON.stringify(claudePendingSidecar()),
  );
}

// mod がターンの終わりに書く、速度とコンテキスト使用量（docs/adr/claude-integration.md）。速度は持たない。
function claudeLive(): Record<string, unknown> {
  return {
    v: 1,
    sessionId: CLAUDE_CHAT_SESSION,
    at: Date.now(),
    tokPerSecond: null,
    context: { tokens: 122_600, window: 1_000_000 },
    // 圧縮の境界より後に読んだ値であること。境界は会話の fixture の時刻（2026-01-01）。
    contextAt: Date.now(),
  };
}

async function writeClaudeLive(root: string) {
  const directory = join(e2eStateDir(root), "claude", "live");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${CLAUDE_CHAT_SESSION}.json`), JSON.stringify(claudeLive()));
}

async function writeClaudeTranscript(root: string, sessionId: string, entries: ClaudeEntry[]) {
  const path = claudeTranscriptPath(root, sessionId);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""));
}

// 起動に失敗する架空モデル。新しいペインやワークツリーの部分成功を、実 CLI に触れずに確かめる。
export const START_FAILS_MODEL_ID = "@demo/start-fails";

// 初回の確認画面で止まる架空モデル。起動は成功するが、最初の agent.prompt だけを
// agent_blocked で断り、引継ぎの拒否と、断られた本文の送り直しを実 CLI に触れずに確かめる。
export const HANDOFF_FAILS_MODEL_ID = "@demo/handoff-fails";

export const STARTUP_MODELS = [
  {
    provider: "example",
    id: "beam-small",
    efforts: {
      pi: ["low", "high"],
      codex: ["low", "medium", "high"],
      opencode: ["eco", "deep-review"],
      // agy は段階を id の末尾に含めて返す（fake-agy が `beam-small-low` のように並べる）。
      agy: ["low", "high"],
    },
  },
  {
    provider: "example",
    id: "beam-long-name-for-mobile-layout",
    efforts: {
      pi: ["minimal", "low", "medium", "high", "xhigh", "max"],
      codex: ["high", "xhigh"],
      opencode: ["fast", "じっくり review"],
      agy: ["high", "xhigh"],
    },
  },
  {
    provider: "example",
    id: "@demo/beam-small",
    efforts: { pi: [], codex: [], opencode: [], agy: [] },
  },
  {
    provider: "example",
    id: START_FAILS_MODEL_ID,
    efforts: { pi: [], codex: [], opencode: [], agy: [] },
  },
  {
    provider: "example",
    id: HANDOFF_FAILS_MODEL_ID,
    efforts: { pi: [], codex: [], opencode: [], agy: [] },
  },
];

// Pi の候補だけに足す別プロバイダー。設定の「一覧に出すモデル」を、プロバイダー 2 群で
// 確かめるために置く。ほかのエージェントの候補は増やさない（docs/e2e.md）。
export const PI_EXTRA_MODELS = [
  { provider: "workshop", id: "drafter", efforts: ["low", "high"] },
  { provider: "workshop", id: "draft-large", efforts: [] },
];

// demo セッション（w1:p1）が使うモデル。会話の effort を切り替えるときに、BFF がセッションの
// モデルで候補を引く。設定や起動の一覧には出さず、架空 pi の RPC だけが知る。
export const PI_SESSION_MODEL = {
  provider: "anthropic",
  id: "claude-sonnet-4-5",
  efforts: ["low", "medium", "high"],
};

// モデルを指定せずに pi を起動したときの既定。架空 Herdr の agent.start と、
// 既定モデルを遅延して読む架空 pi の get_state で同じ値を使う。
export const DEFAULT_PI_MODEL = STARTUP_MODELS[0]!;
export const DEFAULT_PI_EFFORT = "high";

// 実在のユーザー名・リポジトリ名・パスを fixture に写さない。E2E のスクリーンショットは
// ここで作ったデータだけを見せる。
// 設定画面に出すグローバルスキル。実ホームを読まないよう HWC_SKILLS_HOME をこのホームへ向け、
// CLI 自身の設定ディレクトリ（PI_CODING_AGENT_DIR / CLAUDE_CONFIG_DIR / CODEX_HOME）にも置く。
export async function writeSkillHome(root: string): Promise<void> {
  const home = join(root, "home");
  // description が null なら frontmatter に書かない（Claude は無くても読み込む）。
  const skill = async (dir: string, name: string, description: string | null = "説明") => {
    await mkdir(dir, { recursive: true });
    const described = description === null ? "" : `description: ${description}\n`;
    await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\n${described}---\n`);
  };
  // 3 行で畳まれる長さの説明。YAML の折り返し（>-）で書き、複数行の読み取りも通す。
  const longDescription =
    ">-\n  PR またはローカルの差分を読み、正しさと設計の観点から指摘を返す。\n" +
    "  指摘には根拠となる行を添え、直す前に影響範囲を確認する。\n" +
    "  レビュー後は修正案を示し、確認が取れるまで変更を加えない。";
  // manifest.json はバンドルのディレクトリができてから書く。並べて書くと先に走って落ちる。
  await mkdir(join(root, "claude/skills/synced/demo"), { recursive: true });
  await mkdir(join(root, "codex"), { recursive: true });
  await Promise.all([
    skill(join(home, ".agents/skills/review"), "review", longDescription),
    skill(join(home, ".agents/skills/gh"), "gh", "GitHub を操作する。"),
    skill(join(root, "agent/skills/imagegen"), "imagegen", "画像を作る。"),
    skill(join(root, "claude/skills/review"), "review", null),
    // 同期されたスキルは manifest.json を持つバンドルとして置き、設定側で無効にする。
    skill(join(root, "claude/skills/synced/demo/xlsx"), "xlsx", "表計算を扱う。"),
    writeFile(
      join(root, "claude/skills/synced/demo/manifest.json"),
      JSON.stringify({ lastUpdated: 0, skills: [] }),
    ),
    writeFile(
      join(root, "claude/settings.local.json"),
      JSON.stringify({ skillOverrides: { "anthropic-skills:xlsx": "off" } }),
    ),
    writeFile(join(root, "codex/config.toml"), '[[skills.config]]\nname = "gh"\nenabled = false\n'),
  ]);
}

export async function createScenario(root: string): Promise<Scenario> {
  const dashboard = join(root, "work", "acme-dashboard");
  const docs = join(root, "work", "acme-dashboard-docs");
  // 別スペースの同名ペイン（review / shell）を並べるためのワークツリー。w2 とは別に置く。
  const checks = join(root, "work", "acme-dashboard-checks");
  const scratch = join(root, "work", "scratch");
  const plain = join(root, "work", "plain-checkout");
  const sandbox = join(root, "work", "sandbox");
  const agentDir = join(root, "agent");
  const sessionPath = join(agentDir, "sessions", "demo", "session.jsonl");
  const emptySessionPath = join(agentDir, "sessions", "empty", "session.jsonl");

  await Promise.all([
    writeBranch(dashboard, "feat/empty-state"),
    writeBranch(docs, "docs/quickstart"),
    // ローカル名は Herdr の自動生成名のままで、push 先だけ "feat/checks"。PR はローカル名
    // では引けないので、upstream の head 名で引くことをここで確かめる（docs/adr/git-github.md）。
    writeBranch(checks, "worktree/review-checks"),
    writeBranch(plain, "feat/plain"),
    mkdir(scratch, { recursive: true }),
    mkdir(sandbox, { recursive: true }),
    mkdir(join(agentDir, "sessions", "demo"), { recursive: true }),
    mkdir(join(agentDir, "sessions", "empty"), { recursive: true }),
    mkdir(join(root, "bin"), { recursive: true }),
    mkdir(e2eUsageDir(root), { recursive: true }),
  ]);

  // エージェントが書いた画像のプレビュー。チェックアウトの内側に置いた実在の PNG だけが出る。
  // 裸パスは末尾の一覧、画像記法は本文の位置に出る。隣り合う画像記法は 1 行に並ぶ。
  await mkdir(join(dashboard, "docs", "preview"), { recursive: true });
  await Promise.all(
    ["app-icon.png", "empty-state.png", "empty-state-light.png"].map((name) =>
      copyFile(
        fileURLToPath(new URL("../../src/client/assets/apple-touch-icon.png", import.meta.url)),
        join(dashboard, "docs", "preview", name),
      ),
    ),
  );
  // HTML のプレビュー。css と js を相対参照しているので、配信の根とパス形式も通る。
  await Promise.all(
    ["mock.html", "mock.css", "mock.js"].map((name) =>
      copyFile(
        fileURLToPath(new URL(`./preview/${name}`, import.meta.url)),
        join(dashboard, "docs", "preview", name),
      ),
    ),
  );
  // 本文のリンクから開くテキスト。リンクと原文（literal）の違いを並べて見せる。
  await writeFile(
    join(dashboard, "docs", "notes.md"),
    "# 空状態の設計メモ\n\n見出しと本文の間隔は 24px にそろえる。\n",
  );

  // ファイルツリー。ドットファイルと開けないファイルも名前だけ出ることを確かめる。
  // .git はチェックアウトの外に見える構造ではないので、ツリーには出ない。
  await mkdir(join(dashboard, "src"), { recursive: true });
  await mkdir(join(dashboard, "bin"), { recursive: true });
  await Promise.all([
    // Markdown のツリーからのプレビュー。見出し・リスト・コード・表・画像・相対リンクを
    // 1 ファイルに並べ、レンダリングとソース表示の両方を確かめられるようにする。
    writeFile(
      join(dashboard, "README.md"),
      [
        "# acme-dashboard",
        "",
        "空状態の画面を確認するためのチェックアウトです。",
        "",
        "## 開発",
        "",
        "- `bun install`",
        "- `bun run dev`",
        "- [x] 空状態の余白を 24px に揃える",
        "",
        "```ts",
        "const ready = true;",
        "```",
        "",
        "| 画面 | 状態 |",
        "| --- | --- |",
        "| 一覧 | 空 |",
        "| 詳細 | 読み込み中 |",
        "| 設定 | ・保存済み<br>・未保存の変更あり |",
        "",
        // 識別子が折り返せず、表の最小幅が約 800px になる。プレビューの本文幅がそれを下回る
        // （ビューポート 1280px で 636px）と横スクロールになる、確認用の表。
        "| JSON path | live（`~/.config/demo/settings.json`） | リポ（`config/settings.json`） | 管理状態 |",
        "| --- | --- | --- | --- |",
        '| `theme` | `"dark"` | `"dark"` | ✅ 管理（一致） |',
        "| `statusLine.refreshInterval` | `1` | `1` | ✅ 管理（一致） |",
        "| `hooks.SessionStart[0]` | `matcher: ^(startup\\|resume\\|clear\\|compact\\|fork)$` → `demo-agent-state.sh session`（timeout 10） | なし | 🟡 外部所有（意図的にリポ外） |",
        '| `permissions.defaultMode` | `"auto"` | なし | ❌ 未管理 |',
        "",
        "![app icon](docs/preview/app-icon.png)",
        "",
        "設計メモは [notes](docs/notes.md) にあります。",
        "",
      ].join("\n"),
    ),
    writeFile(join(dashboard, "package.json"), '{ "name": "acme-dashboard" }\n'),
    writeFile(join(dashboard, ".gitignore"), "node_modules\n"),
    writeFile(join(dashboard, "bun.lock"), "lockfile\n"),
    // 拡張子で決まる YAML と、拡張子の無いスクリプトの shebang。どちらも色が付く。
    writeFile(
      join(dashboard, "docs", "ci.yml"),
      [
        "name: checks",
        "on: push",
        "jobs:",
        "  test:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: bun test",
        "      - name: Lint",
        "        run: |",
        "          bun run lint",
        "          bun run fmt:check",
        "        env:",
        "          CI: true",
        "",
      ].join("\n"),
    ),
    writeFile(
      join(dashboard, "bin", "deploy"),
      '#!/usr/bin/env bash\nset -euo pipefail\necho "deploying"\n',
      { mode: 0o700 },
    ),
    writeFile(join(dashboard, "src", "main.ts"), "export const ready = true;\n"),
  ]);

  // .gitignore が無視するフォルダ。ツリーでは出したまま淡色にし、開く道も残す。
  // 上の Promise.all は並行に走るので、親のフォルダはここで作ってから書く。
  await mkdir(join(dashboard, "node_modules", "demo"), { recursive: true });
  await writeFile(
    join(dashboard, "node_modules", "demo", "package.json"),
    '{ "name": "demo", "version": "1.0.0" }\n',
  );

  await writeSkillHome(root);

  // 添付チップは保存済みファイルの実バイト数を出す。会話の注記は basename しか使わないが、
  // 大きさを出すために実ファイルを状態ディレクトリへ置く。
  const attachmentDir = join(e2eStateDir(root), "attachments", "w1:p1");
  await mkdir(attachmentDir, { recursive: true });
  // Claude の会話に出す添付チップ。名前と大きさだけを出し、パスは本文に残さない。
  const claudeAttachmentDir = join(e2eStateDir(root), "attachments", "w2:p2");
  await mkdir(claudeAttachmentDir, { recursive: true });

  await Promise.all([
    writeFile(join(claudeAttachmentDir, "quickstart-review.pdf"), Buffer.alloc(12 * 1024)),
    writeClaudeTranscript(root, CLAUDE_CHAT_SESSION, claudeChatTranscript()),
    writeClaudeTranscript(root, CLAUDE_PENDING_SESSION, claudePendingTranscript()),
    writeClaudePendingSidecar(root),
    writeAgyTranscript(root),
    writeAgyAskTranscript(root),
    writeClaudeLive(root),
    writeCodexThread(root, CODEX_LIVE_SESSION, "beam-small", [
      {
        id: "turn_live_older",
        startedAt: 1767258100,
        items: [
          {
            type: "userMessage",
            id: "ul0",
            content: [{ type: "text", text: "前回の作業を確認してください。" }],
          },
          { type: "agentMessage", id: "al0", text: "前回の確認は完了しています。" },
        ],
      },
    ]),
    writeFile(join(attachmentDir, "empty-state-reference.zip"), Buffer.alloc(2 * 1024 * 1024)),
    writeFile(join(agentDir, "models-store.json"), JSON.stringify(modelStore)),
    writeFile(sessionPath, sessionLines.map((line) => `${line}\n`).join("")),
    writeFile(emptySessionPath, `${JSON.stringify(emptySessionHeader)}\n`),
    writeCodexThread(root, "thread_demo", "beam-small", [
      {
        id: "turn_older",
        startedAt: 1767257900,
        items: [
          {
            type: "userMessage",
            id: "u0",
            content: [{ type: "text", text: "前回のレビューで確認した点です。" }],
          },
          {
            type: "agentMessage",
            id: "a0",
            text: "前回の指摘は反映されています。",
          },
        ],
      },
      {
        id: "turn_compaction",
        startedAt: 1767257950,
        items: [
          {
            type: "contextCompaction",
            id: "c1",
            startedAtMs: 1767257950000,
            completedAtMs: 1767257952000,
          },
        ],
      },
      {
        id: "turn_demo",
        startedAt: 1767258000,
        items: [
          {
            type: "userMessage",
            id: "u1",
            content: [{ type: "text", text: "空状態の変更をレビューしてください。" }],
          },
          {
            type: "commandExecution",
            id: "x1",
            command: "bun run test",
            cwd: "/home/example/work",
            status: "completed",
            exitCode: 0,
            startedAtMs: 1767258001000,
            completedAtMs: 1767258004000,
          },
          {
            type: "commandExecution",
            id: "x2",
            command: "rm -rf build",
            cwd: "/home/example/work",
            status: "declined",
            startedAtMs: 1767258005000,
          },
          {
            type: "agentMessage",
            id: "a1",
            text: "## レビュー結果\n\n- 空状態の分岐と余白は揃っています。\n- 追加の修正はありません。",
          },
        ],
      },
    ]),
    writeCodexThread(root, CODEX_PERMISSION_THREAD, "beam-small", [
      {
        id: "turn_permission",
        startedAt: 1767258100,
        items: [
          {
            type: "userMessage",
            id: "u2",
            content: [{ type: "text", text: "架空の PR を作成してください。" }],
          },
          {
            type: "agentMessage",
            id: "a2",
            text: "承認をもらってから、デモ用の PR を作成します。",
          },
        ],
      },
    ]),
    // 実機の Codex は週の枠だけを返す（5 時間枠なし）。窓は期間で見分けるので、primary に週を置く。
    writeFile(
      join(e2eUsageDir(root), "codex-account.json"),
      JSON.stringify({
        account: { type: "chatgpt", email: "demo@example.com", planType: "plus" },
        requiresOpenaiAuth: true,
      }),
    ),
    writeFile(
      join(e2eUsageDir(root), "codex-rate-limits.json"),
      JSON.stringify({
        rateLimits: {
          limitId: "codex",
          primary: {
            usedPercent: 28,
            windowDurationMins: 10_080,
            resetsAt: Math.floor(Date.now() / 1000) + 5 * 24 * 60 * 60,
          },
          secondary: null,
        },
      }),
    ),
    // 実機の Claude は `claude auth status` の JSON と、`/usage` の `result` の文章を返す。
    // 2 行のほかの行は、読まずに捨てる対象として実機の形を写す（値は架空）。
    writeFile(
      join(e2eUsageDir(root), "claude-auth.json"),
      JSON.stringify({
        loggedIn: true,
        authMethod: "claude.ai",
        loginExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60_000).toISOString(),
        email: "demo@example.com",
        orgName: "Example Org",
        subscriptionType: "pro",
      }),
    ),
    writeFile(
      join(e2eUsageDir(root), "claude-usage.txt"),
      [
        "You are currently using your subscription to power your Claude Code usage.",
        "",
        `Current session: 41% used · resets ${claudeResetText(Date.now() + 2 * 60 * 60_000, Date.now())}`,
        `Current week (all models): 63% used · resets ${claudeResetText(Date.now() + 4 * 24 * 60 * 60_000, Date.now())}`,
        "",
        "What's contributing to your usage?",
        "Approximate · sessions on this machine only · shares overlap",
        "",
        "Last 24h · 12 requests · 3 sessions",
        "  60%  Start fresh when you switch tasks · run /clear",
        "  Top skills: /demo-skill 70%, /other-skill 30%",
        "",
        "Last 7d · 80 requests · 14 sessions",
        "  Top skills: /demo-skill 55%, /other-skill 45%",
      ].join("\n"),
    ),
    // 実機の agy は、`models` の終了コードで接続を示し、`/usage` の JSON に bucket を並べる。
    // `3p-*`（Claude・GPT 経由の枠）の reset_time は epoch。response の TSV は読まない対象で、
    // 読み違えたら足元の値が変わるよう、bucket と食い違う値を入れる（値は架空）。
    writeFile(join(e2eUsageDir(root), "agy-auth.json"), JSON.stringify({ signedIn: true })),
    writeFile(
      join(e2eUsageDir(root), "agy-usage.json"),
      JSON.stringify({
        conversation_id: "",
        status: "SUCCESS",
        response: "gemini-5h\t5%\ngemini-weekly\t5%",
        duration_seconds: 0,
        num_turns: 0,
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
        command: {
          name: "usage",
          data: {
            description: "Usage for demo models",
            groups: [
              {
                name: "Gemini Models",
                description: "Demo group",
                buckets: [
                  agyBucket("gemini-weekly", "weekly", 0.3412, Date.now() + 4 * 24 * 60 * 60_000),
                  agyBucket("gemini-5h", "5h", 0.7931, Date.now() + 2 * 60 * 60_000),
                  agyBucket("3p-weekly", "weekly", 1, 0),
                  agyBucket("3p-5h", "5h", 1, 0),
                ],
              },
            ],
          },
        },
      }),
    ),
    // 実機（OpenCode 2.4.4）の応答と同じ形。status が ok 以外のときの percent は未確認。rolling・weekly・monthly を
    // { status, percent, resetsAt } で返す。percent は百分率（値は架空）。
    writeFile(
      join(e2eUsageDir(root), "opencode-go-usage.json"),
      JSON.stringify({
        usage: {
          rolling: opencodeGoWindow(12.5, Date.now() + 2 * 60 * 60_000),
          weekly: opencodeGoWindow(47, Date.now() + 4 * 24 * 60 * 60_000),
          monthly: opencodeGoWindow(83, Date.now() + 20 * 24 * 60 * 60_000),
        },
      }),
    ),
    writeFile(join(e2eUsageDir(root), "opencode-go-status.json"), JSON.stringify({ status: 200 })),
    writeWrapper(root, "claude", "fake-claude.ts"),
    writeWrapper(root, "codex", "fake-codex.ts"),
    writeWrapper(root, "pi", "fake-pi.ts"),
    writeWrapper(root, "opencode", "fake-opencode-cli.ts"),
    writeWrapper(root, "agy", "fake-agy.ts"),
    writeWrapper(root, "gh", "fake-gh.ts"),
    writeWrapper(root, "git", "fake-git.ts"),
    writeFile(
      join(root, "git-state.json"),
      JSON.stringify({
        [dashboard]: {
          upstream: "origin/feat/empty-state",
          ahead: 1,
          behind: 2,
          hasRemote: true,
          remoteUrl: "https://github.com/example/acme-dashboard.git",
          // .gitignore の `node_modules` に当たる項目。ツリーでは淡色で出る。
          ignored: ["node_modules"],
          // ツリーの変更の印。ステージ済み・未ステージ・両方・追加・未追跡を 1 つずつ並べる。
          changes: [
            "M  README.md",
            "MM package.json",
            " M src/main.ts",
            "A  docs/ci.yml",
            "?? bun.lock",
            "?? docs/notes.md",
          ],
          // プレビューの差分。README は 3 つの hunk（長い表の行を含む）、package.json と
          // main.ts は 1 行の書き換え。ci.yml と notes.md（未追跡）は実ファイルから全行追加になる。
          diffs: {
            "README.md": [
              "@@ -7,5 +7,5 @@",
              " - `bun install`",
              " - `bun run dev`",
              "-- [ ] 空状態の余白を 16px に揃える",
              "+- [x] 空状態の余白を 24px に揃える",
              " ",
              " ```ts",
              "@@ -24,3 +24,3 @@",
              " | `statusLine.refreshInterval` | `1` | `1` | ✅ 管理（一致） |",
              "-| `hooks.SessionStart[0]` | `matcher: ^(startup\\|resume\\|clear\\|compact)$` → `demo-agent-state.sh session`（timeout 10） | なし | 🟡 外部所有 |",
              "+| `hooks.SessionStart[0]` | `matcher: ^(startup\\|resume\\|clear\\|compact\\|fork)$` → `demo-agent-state.sh session`（timeout 10） | なし | 🟡 外部所有（意図的にリポ外） |",
              ' | `permissions.defaultMode` | `"auto"` | なし | ❌ 未管理 |',
              "@@ -29,2 +29,2 @@",
              " ",
              "-設計メモは notes.md を参照してください。",
              "+設計メモは [notes](docs/notes.md) にあります。",
              "",
            ].join("\n"),
            "package.json": [
              "@@ -1 +1 @@",
              '-{ "name": "dashboard" }',
              '+{ "name": "acme-dashboard" }',
              "",
            ].join("\n"),
            "src/main.ts": [
              "@@ -1 +1 @@",
              "-export const ready = false;",
              "+export const ready = true;",
              "",
            ].join("\n"),
          },
        },
        [docs]: {
          upstream: "origin/docs/quickstart",
          ahead: 0,
          behind: 1,
          hasRemote: true,
          remoteUrl: "https://github.com/example/acme-dashboard.git",
        },
        [checks]: {
          upstream: "origin/feat/checks",
          ahead: 2,
          behind: 0,
          hasRemote: true,
          remoteUrl: "https://github.com/example/acme-dashboard.git",
        },
        [plain]: {
          upstream: null,
          ahead: 0,
          behind: 0,
          hasRemote: false,
        },
      }),
    ),
  ]);

  const snapshot: HerdrSnapshot = {
    focused_workspace_id: "w1",
    focused_tab_id: "w1:t1",
    focused_pane_id: "w1:p1",
    workspaces: [
      {
        workspace_id: "w1",
        label: "acme-dashboard",
        agent_status: "working",
        focused: true,
        worktree: {
          repo_name: "acme-dashboard",
          repo_root: dashboard,
          checkout_path: dashboard,
          is_linked_worktree: false,
        },
      },
      {
        workspace_id: "w2",
        label: "acme-dashboard (docs)",
        agent_status: "blocked",
        focused: false,
        worktree: {
          repo_name: "acme-dashboard",
          repo_root: dashboard,
          checkout_path: docs,
          is_linked_worktree: true,
        },
      },
      // 別スペースの同名ペイン。同一スペース内の同名（w1 の review / shell）と並べても、
      // タブの 2 段目とセル見出しのスペース名で区別できることを確かめる。
      {
        workspace_id: "w4",
        label: "acme-dashboard (checks)",
        agent_status: "idle",
        focused: false,
        worktree: {
          repo_name: "acme-dashboard",
          repo_root: dashboard,
          checkout_path: checks,
          is_linked_worktree: true,
        },
      },
      {
        workspace_id: "w3",
        label: "scratch",
        agent_status: "idle",
        focused: false,
        worktree: null,
      },
      // Herdr には worktree として登録されていないが、チェックアウトは git 管理下。
      // BFF が git から種別を補い、リポジトリのアイコンになることを確かめる。
      {
        workspace_id: "w5",
        label: "plain-checkout",
        agent_status: "idle",
        focused: false,
        worktree: null,
      },
      // 同じ場所を指す Herdr ネイティブのスペース。片方は誤って開いた重複として、
      // 一覧では 1 つの場所に束ねる。
      {
        workspace_id: "w6",
        label: "sandbox",
        agent_status: "idle",
        focused: false,
        worktree: null,
      },
      {
        workspace_id: "w7",
        label: "sandbox",
        agent_status: "idle",
        focused: false,
        worktree: null,
      },
    ],
    tabs: [
      {
        tab_id: "w1:t1",
        workspace_id: "w1",
        label: "web",
        agent_status: "working",
        focused: true,
      },
      {
        tab_id: "w1:t2",
        workspace_id: "w1",
        label: "checks",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w2:t1",
        workspace_id: "w2",
        label: "docs",
        agent_status: "blocked",
        focused: false,
      },
      // 会話を表示する idle の Claude。`w2:t1` に足すと分割セルになり、読み幅が半分になる。
      {
        tab_id: "w2:t2",
        workspace_id: "w2",
        label: "quickstart",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w4:t1",
        workspace_id: "w4",
        label: "review",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w3:t1",
        workspace_id: "w3",
        label: "notes",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w5:t1",
        workspace_id: "w5",
        label: "main",
        agent_status: "idle",
        focused: false,
      },
      // ラベルの無いエージェントのペイン。端末タイトルはスペース名と同じになり、
      // タブ・セル見出し・一覧が名前ではなくエージェント名で揃うことを確かめる。
      {
        tab_id: "w5:t2",
        workspace_id: "w5",
        label: "worker",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w6:t1",
        workspace_id: "w6",
        label: "1",
        agent_status: "idle",
        focused: false,
      },
      {
        tab_id: "w7:t1",
        workspace_id: "w7",
        label: "1",
        agent_status: "idle",
        focused: false,
      },
    ],
    panes: [
      {
        pane_id: "w1:p1",
        workspace_id: "w1",
        tab_id: "w1:t1",
        cwd: dashboard,
        label: "frontend",
        agent_status: "working",
        focused: true,
        agent_session: {
          agent: "pi",
          source: "integration",
          kind: "path",
          value: sessionPath,
        },
      },
      {
        pane_id: "w1:p2",
        workspace_id: "w1",
        tab_id: "w1:t1",
        cwd: dashboard,
        label: "shell",
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w1:p3",
        workspace_id: "w1",
        tab_id: "w1:t2",
        cwd: dashboard,
        label: "review",
        agent_status: "idle",
        focused: false,
        agent_session: { agent: "codex", source: "herdr:codex", kind: "id", value: "thread_demo" },
      },
      {
        pane_id: "w1:p4",
        workspace_id: "w1",
        tab_id: "w1:t2",
        cwd: dashboard,
        label: "new",
        agent_status: "idle",
        focused: false,
        agent_session: {
          agent: "pi",
          source: "integration",
          kind: "path",
          value: emptySessionPath,
        },
      },
      // アクティブ一覧の束と、既読で完了から待機に変わる行を確かめるための done。
      // ラベルは帯のワークスペース名で始まり、行では残り（api）だけが出る。
      {
        pane_id: "w1:p5",
        workspace_id: "w1",
        tab_id: "w1:t2",
        cwd: dashboard,
        label: "acme-dashboard-api",
        agent_status: "done",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w2:p1",
        workspace_id: "w2",
        tab_id: "w2:t1",
        cwd: docs,
        label: "writer",
        // blocked のまま、応答待ち（AskUserQuestion）の transcript を持つ。会話のままカードを
        // 出し、端末出力へはカードの切替で移る。
        agent_status: "blocked",
        focused: false,
        agent_session: {
          agent: "claude",
          source: "herdr:claude",
          kind: "id",
          value: CLAUDE_PENDING_SESSION,
        },
      },
      {
        pane_id: "w2:p2",
        workspace_id: "w2",
        tab_id: "w2:t2",
        cwd: docs,
        label: "quickstart",
        agent_status: "idle",
        focused: false,
        agent_session: {
          agent: "claude",
          source: "herdr:claude",
          kind: "id",
          value: CLAUDE_CHAT_SESSION,
        },
      },
      // 別スペースの review と shell。w1 の review / shell と同じ名前で、スペースが違う。
      {
        pane_id: "w4:p1",
        workspace_id: "w4",
        tab_id: "w4:t1",
        cwd: checks,
        label: "review",
        agent_status: "idle",
        focused: false,
        agent_session: { agent: "codex", source: "herdr:codex", kind: "id", value: "thread_demo" },
      },
      {
        pane_id: "w4:p2",
        workspace_id: "w4",
        tab_id: "w4:t1",
        cwd: checks,
        label: "shell",
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p1",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "notes",
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p2",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "folder-trust",
        agent_status: "blocked",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p3",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "folder-trust-saved",
        agent_status: "idle",
        focused: false,
        agent_session: { agent: "codex", source: "herdr:codex", kind: "id", value: "thread_demo" },
      },
      {
        pane_id: "w3:p4",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "codex-start",
        agent_status: "idle",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p5",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "pi-trust",
        // 実 Herdr は pi の信頼確認を blocked として検出しない。会話が無いペインでも
        // 画面から確認を見つけられることを、この状態で確かめる。
        agent_status: "idle",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p6",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "agy-chat",
        agent_status: "idle",
        focused: false,
        agent_session: {
          agent: "agy",
          source: "herdr:antigravity_cli",
          kind: "id",
          value: AGY_CHAT_SESSION,
        },
      },
      {
        pane_id: "w3:p7",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "agy-trust",
        agent_status: "blocked",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p8",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "agy-ask",
        // 1 問目は単一選択のページ。実 Herdr はこのページだけを blocked と検出する。
        agent_status: "blocked",
        focused: false,
        agent_session: {
          agent: "agy",
          source: "herdr:antigravity_cli",
          kind: "id",
          value: AGY_ASK_SESSION,
        },
      },
      {
        pane_id: "w3:p9",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "agy-permission",
        // 承認のダイアログが出ている間、実 Herdr はペインを blocked にする。
        agent_status: "blocked",
        focused: false,
        agent_session: {
          agent: "agy",
          source: "herdr:antigravity_cli",
          kind: "id",
          value: AGY_PERMISSION_SESSION,
        },
      },
      {
        pane_id: "w3:p10",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "codex-permission",
        // 承認のダイアログが出ている間、実 Herdr はペインを blocked にする。
        agent_status: "blocked",
        focused: false,
        agent_session: {
          agent: "codex",
          source: "herdr:codex",
          kind: "id",
          value: CODEX_PERMISSION_THREAD,
        },
      },
      {
        pane_id: "w3:p11",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "codex-chat",
        agent_status: "idle",
        focused: false,
        agent_session: {
          agent: "codex",
          source: "herdr:codex",
          kind: "id",
          value: CODEX_LIVE_SESSION,
        },
      },
      {
        pane_id: "w3:p12",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "claude-start",
        agent_status: "idle",
        focused: false,
        agent_session: {
          agent: "claude",
          source: "herdr:claude",
          kind: "id",
          value: CLAUDE_START_SESSION,
        },
      },
      {
        pane_id: "w3:p13",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "codex-outside",
        agent_status: "idle",
        focused: false,
        // hwc の外で起動した Codex は、最初のターンを過ぎても会話 ID が付かない。
        agent_session: null,
      },
      {
        pane_id: "w3:p14",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "claude-trust",
        // 実 Claude は信頼確認の間 blocked を報告し、会話はまだ無い。
        agent_status: "blocked",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w3:p15",
        workspace_id: "w3",
        tab_id: "w3:t1",
        cwd: scratch,
        label: "opencode-ask",
        // 実 Herdr は OpenCode の質問ダイアログの間、ペインを blocked にする（2.5.1）。
        agent_status: "blocked",
        focused: false,
        agent_session: {
          agent: "opencode",
          source: "herdr:opencode",
          kind: "id",
          value: OPENCODE_ASK_SESSION,
        },
      },
      {
        pane_id: "w5:p1",
        workspace_id: "w5",
        tab_id: "w5:t1",
        cwd: plain,
        label: "shell",
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w5:p2",
        workspace_id: "w5",
        tab_id: "w5:t2",
        cwd: plain,
        label: null,
        agent_status: "idle",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w6:p1",
        workspace_id: "w6",
        tab_id: "w6:t1",
        cwd: sandbox,
        label: null,
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
      {
        pane_id: "w7:p1",
        workspace_id: "w7",
        tab_id: "w7:t1",
        cwd: sandbox,
        label: null,
        agent_status: "unknown",
        focused: false,
        agent_session: null,
      },
    ],
    agents: [
      {
        pane_id: "w1:p1",
        workspace_id: "w1",
        cwd: dashboard,
        agent: "pi",
        terminal_title_stripped: "acme-dashboard",
      },
      {
        pane_id: "w1:p3",
        workspace_id: "w1",
        cwd: dashboard,
        agent: "codex",
        terminal_title_stripped: "acme-dashboard",
      },
      {
        pane_id: "w1:p4",
        workspace_id: "w1",
        cwd: dashboard,
        agent: "pi",
        terminal_title_stripped: "acme-dashboard",
      },
      {
        pane_id: "w1:p5",
        workspace_id: "w1",
        cwd: dashboard,
        agent: "pi",
        terminal_title_stripped: "acme-dashboard",
      },
      {
        pane_id: "w2:p1",
        workspace_id: "w2",
        cwd: docs,
        agent: "claude",
        terminal_title_stripped: "docs",
      },
      {
        pane_id: "w2:p2",
        workspace_id: "w2",
        cwd: docs,
        agent: "claude",
        terminal_title_stripped: "docs",
      },
      ...["w3:p2", "w3:p3"].map((pane_id) => ({
        pane_id,
        workspace_id: "w3",
        cwd: scratch,
        agent: "codex",
        terminal_title_stripped: "scratch",
      })),
      // hwc の agent.start が付けた名前（agentNameForPane）。会話 ID が付く前でも会話から始まる。
      {
        pane_id: "w3:p4",
        workspace_id: "w3",
        cwd: scratch,
        agent: "codex",
        name: "hwc-w3-p4",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w4:p1",
        workspace_id: "w4",
        cwd: checks,
        agent: "codex",
        terminal_title_stripped: "checks",
      },
      {
        pane_id: "w5:p2",
        workspace_id: "w5",
        cwd: plain,
        agent: "pi",
        terminal_title_stripped: "plain-checkout",
      },
      {
        pane_id: "w3:p5",
        workspace_id: "w3",
        cwd: scratch,
        agent: "pi",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p6",
        workspace_id: "w3",
        cwd: scratch,
        agent: "agy",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p7",
        workspace_id: "w3",
        cwd: scratch,
        agent: "agy",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p8",
        workspace_id: "w3",
        cwd: scratch,
        agent: "agy",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p9",
        workspace_id: "w3",
        cwd: scratch,
        agent: "agy",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p10",
        workspace_id: "w3",
        cwd: scratch,
        agent: "codex",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p11",
        workspace_id: "w3",
        cwd: scratch,
        agent: "codex",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p12",
        workspace_id: "w3",
        cwd: scratch,
        agent: "claude",
        terminal_title_stripped: "scratch",
      },
      // 名前が hwc の付けるものでない（agent.start 以外で起動した）Codex。
      {
        pane_id: "w3:p13",
        workspace_id: "w3",
        cwd: scratch,
        agent: "codex",
        name: "codex",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p14",
        workspace_id: "w3",
        cwd: scratch,
        agent: "claude",
        terminal_title_stripped: "scratch",
      },
      {
        pane_id: "w3:p15",
        workspace_id: "w3",
        cwd: scratch,
        agent: "opencode",
        terminal_title_stripped: "scratch",
      },
    ],
  };

  return {
    snapshot,
    foreground: {
      // シェルで開発サーバーが動いているペイン。タブ名がコマンドとポートに変わり、
      // 停止ボタンが出る。
      "w1:p2": { cmdline: "bun --watch src/server.ts", listen: true },
    },
    outputs: {
      ...outputs,
      // 入力を受け付けるペインには画面がある。空の検出フレームは、再描画中かもしれない
      // ため folder-trust が入力欄を閉じる（docs/adr/pi-integration.md）。
      "w1:p4": "› Ask pi to do anything\n",
      "w1:p5": "$ echo done\ndone\n$",
      "w3:p2": FOLDER_TRUST_SCREEN,
      "w3:p3": FOLDER_TRUST_SCREEN,
      "w3:p4": CODEX_START_SCREEN,
      "w3:p5": PI_TRUST_SCREEN,
      "w3:p6": "> \n",
      "w3:p7": AGY_TRUST_SCREEN,
      "w3:p8": renderAgyAsk(AGY_ASK_START),
      "w3:p9": AGY_PERMISSION_SCREEN,
      "w3:p10": CODEX_PERMISSION_SCREEN,
      "w3:p11": "› Ask Codex to do anything\n",
      "w3:p12": CLAUDE_START_SCREEN,
      "w3:p13": "› 前回の続きから進めてください\n\n  作業中の内容は、この端末にだけ出ます。\n",
      "w3:p14": CLAUDE_TRUST_SCREEN,
      "w3:p15": OPENCODE_ASK_SCREEN,
      "w5:p1": "$ git status\nOn branch feat/plain\nnothing to commit\n$",
      "w5:p2": "› Ask pi to do anything\n",
      "w6:p1": "$ ",
      "w7:p1": "$ ",
    },
  };
}

async function writeBranch(directory: string, branch: string): Promise<void> {
  await mkdir(join(directory, ".git"), { recursive: true });
  await writeFile(join(directory, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
}

const modelStore = {
  anthropic: {
    models: [{ id: "claude-sonnet-4-5", contextWindow: 200_000 }],
  },
};

const sessionHeader = {
  type: "session",
  version: 3,
  id: "e2e-demo",
  timestamp: "2026-01-01T09:00:00.000Z",
  cwd: "/home/dev/work/acme-dashboard",
};

const emptySessionHeader = {
  ...sessionHeader,
  id: "e2e-empty",
  timestamp: "2026-01-02T09:00:00.000Z",
};

// Pi のツール呼び出しの履歴。上から順に parentId でつなぎ、時刻は 5ms ずつ進める。
// call_read_1 は別のターンでも再利用する（provider が toolCallId を再利用する形）。
function piToolSteps(
  parentId: string,
  start: string,
  steps: ReadonlyArray<{ id: string; message: Record<string, unknown> }>,
) {
  let parent = parentId;
  let at = Date.parse(start);
  return steps.map(({ id, message }) => {
    const entry = {
      type: "message",
      id,
      parentId: parent,
      timestamp: new Date(at).toISOString(),
      message: { ...message, timestamp: at },
    };
    parent = id;
    at += 5;
    return entry;
  });
}

const piCall = (id: string, name: string, args: Record<string, unknown>) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

const piToolResult = (
  id: string,
  toolCallId: string,
  toolName: string,
  fields: Record<string, unknown> = {},
) => ({
  id,
  message: {
    role: "toolResult",
    toolCallId,
    toolName,
    content: [{ type: "text", text: "出力は会話に出ない" }],
    isError: false,
    ...fields,
  },
});

const piTurn = (id: string, content: unknown[]) => ({
  id,
  message: { role: "assistant", content, model: "claude-sonnet-4-5", provider: "anthropic" },
});

// hwc の MCP でエージェントを起動する呼び出し。結果は l1 の起動結果の行になるので、塊には出ない。
const piLaunchCall = piToolSteps("d3", "2026-01-01T09:00:12.700Z", [
  piTurn("ta0", [piCall("launch-1", "mcp__hwc__launch_agent", { name: "調査" })]),
]);

// 起動結果の後ろの調査。本文の無い呼び出しだけのターン、再利用された toolCallId、失敗、
// `server: tool` の畳み、回答済みの ask_user（Q&A の行になる）、結果の無い呼び出しを含む。
const piToolEntries = piToolSteps("l1", "2026-01-01T09:00:12.810Z", [
  {
    id: "u4",
    message: {
      role: "user",
      content: "空状態の原因になりそうなファイルを調べて、直してください。",
    },
  },
  piTurn("ta1", [piCall("call_read_1", "read", { path: "src/components/EmptyState.tsx" })]),
  piToolResult("tr1", "call_read_1", "read"),
  piTurn("ta2", [piCall("call_read_1", "read", { path: "src/pages/Dashboard.tsx" })]),
  piToolResult("tr2", "call_read_1", "read"),
  piTurn("ta3", [
    { type: "text", text: "分岐を直して、lint を通します。" },
    piCall("call_edit_1", "edit", {
      path: "src/pages/Dashboard.tsx",
      edits: [{ oldText: "items === null", newText: "items.length === 0" }],
    }),
    piCall("call_bash_1", "bash", { command: "bun run lint src", timeout: 60 }),
    piCall("call_delegate_1", "mcp__hwc__delegate", {
      target: "w1:p3",
      prompt: "差分のレビューをお願いします。",
    }),
    piCall("call_unfinished", "read", { path: "docs/never-finished.md" }),
  ]),
  piToolResult("tr3", "call_edit_1", "edit"),
  piToolResult("tr4", "call_bash_1", "bash", { isError: true }),
  piToolResult("tr5", "call_delegate_1", "mcp__hwc__delegate"),
  piTurn("ta4", [
    piCall("call_ask_1", "ask_user", {
      question: "空状態のテストも足しますか？",
      options: ["足す", "足さない"],
      recommended: "足す",
    }),
  ]),
  piToolResult("tr6", "call_ask_1", "ask_user", {
    content: [{ type: "text", text: "ユーザーの回答: 足す" }],
    details: { status: "answered", kind: "option", askId: "ask-history-1" },
  }),
  piTurn("ta5", [
    { type: "text", text: "テストを足します。" },
    piCall("call_exec_1", "exec_command", { cmd: "git status --short", workdir: "/work/app" }),
    piCall("call_patch_1", "apply_patch", { input: "*** Begin Patch\n*** End Patch" }),
    piCall("call_code_1", "codemode", { code: "await tools.github.list_issues()" }),
  ]),
  piToolResult("tr7", "call_exec_1", "exec_command"),
  piToolResult("tr8", "call_patch_1", "apply_patch"),
  piToolResult("tr9", "call_code_1", "codemode"),
]);

const sessionEntries = [
  {
    type: "message",
    id: "u1",
    parentId: null,
    timestamp: "2026-01-01T09:00:01.000Z",
    message: {
      role: "user",
      content: "ダッシュボードが空のときに、余白だけ残って案内が出ません。原因を見て直したいです。",
      timestamp: Date.parse("2026-01-01T09:00:01.000Z"),
    },
  },
  {
    type: "message",
    id: "a1",
    parentId: "u1",
    timestamp: "2026-01-01T09:00:02.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "空状態の分岐が `items.length === 0` ではなく `items === null` になっていました。`EmptyState` を出し、余白はカードと同じ 24px に揃えるのがよさそうです。",
        },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:02.000Z"),
      usage: {
        input: 38_000,
        output: 4_000,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 42_000,
      },
    },
  },
  {
    type: "message",
    id: "u2",
    parentId: "a1",
    timestamp: "2026-01-01T09:00:03.000Z",
    message: {
      role: "user",
      content:
        "その方針でお願いします。テストも 1 本足してください。\n\n<attached_files>\n- /tmp/hwc-e2e/attachments/w1:p1/empty-state-reference.zip\n</attached_files>",
      timestamp: Date.parse("2026-01-01T09:00:03.000Z"),
    },
  },
  {
    type: "message",
    id: "a2",
    parentId: "u2",
    timestamp: "2026-01-01T09:00:04.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "`EmptyState` を追加し、空配列のときに案内を出すようにしました。`empty-state.test.ts` に表示のテストを 1 本足しています。",
        },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:04.000Z"),
      usage: {
        input: 42_000,
        output: 6_000,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 48_000,
      },
    },
  },
  {
    type: "thinking_level_change",
    id: "t1",
    parentId: "a2",
    timestamp: "2026-01-01T09:00:05.000Z",
    thinkingLevel: "high",
  },
  {
    type: "compaction",
    id: "c1",
    parentId: "t1",
    timestamp: "2026-01-01T09:00:06.000Z",
    summary: "以前の会話では、空状態の分岐とテスト追加の方針を確認しました。",
    firstKeptEntryId: "u2",
    tokensBefore: 48_000,
  },
  {
    type: "message",
    id: "a3",
    parentId: "c1",
    timestamp: "2026-01-01T09:00:07.000Z",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: "空状態の表示とテストを再確認しました。追加の修正はありません。" },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:07.000Z"),
      usage: {
        input: 4_000,
        output: 1_000,
        cacheRead: 7_000,
        cacheWrite: 0,
        totalTokens: 12_000,
      },
    },
  },
  {
    type: "message",
    id: "a3-preview",
    parentId: "a3",
    timestamp: "2026-01-01T09:00:08.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "空状態の確認に使った画面です。`docs/preview/app-icon.png` に置きました。\n\n![空状態のモック](docs/preview/empty-state.png)\n\n![空状態のモック（ライト）](docs/preview/empty-state-light.png)",
        },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:08.000Z"),
      usage: {
        input: 4_000,
        output: 1_000,
        cacheRead: 7_000,
        cacheWrite: 0,
        totalTokens: 12_000,
      },
    },
  },
  // 失敗したターン。本文が空なので、拾わないと送信が届いていないように見える。
  // pi は自動リトライの試行ごとに書くので、同じ失敗を 3 回続けて置く（1 行に畳まれる）。
  ...[1, 2, 3].map((attempt) => {
    // 文字列連結で秒を作ると 3 回目が 09:00:010 になる。時刻を数値で進める。
    const at = Date.parse("2026-01-01T09:00:08.000Z") + attempt * 1_000;
    return {
      type: "message",
      id: `a${3 + attempt}`,
      // 画像のメッセージを本流に挟む。parentId の鎖から外れた枝は会話に出ない。
      parentId: attempt === 1 ? "a3-preview" : `a${2 + attempt}`,
      timestamp: new Date(at).toISOString(),
      message: {
        role: "assistant",
        content: [],
        model: "claude-sonnet-4-5",
        provider: "anthropic",
        stopReason: "error",
        errorMessage:
          '429: {"type":"server_error","message":"Upstream request failed: the model is at capacity; retry shortly (after 30 s)"}',
        timestamp: at,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
      },
    };
  }),
  // エージェントが書いた HTML。押すとプレビューのタブが開く。
  {
    type: "message",
    id: "a7-preview",
    parentId: "a6",
    timestamp: "2026-01-01T09:00:12.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: "空状態のモックを HTML で作りました。[モック](docs/preview/mock.html) で確認できます。\n\n設計メモは [notes.md](docs/notes.md)、スクショは [app-icon.png](docs/preview/app-icon.png) にあります。\n\n同じパスを裸で書いた docs/notes.md は押せません。\n\n行を指すと [README.md](README.md:12) のように開きます。",
        },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:12.000Z"),
      usage: {
        input: 4_000,
        output: 2_000,
        cacheRead: 8_000,
        cacheWrite: 0,
        totalTokens: 14_000,
      },
    },
  },
  // 別のペインのエージェントから hwc の MCP で届いた依頼と返却。編集対象（u3）より前に置き、
  // 専用表示と「鉛筆が出ない」ことをあわせて確かめる。
  {
    type: "message",
    id: "d1",
    parentId: "a7-preview",
    timestamp: "2026-01-01T09:00:12.200Z",
    message: {
      role: "user",
      content: delegateText(
        "w1:p3",
        "空状態のテストケースに境界値を 1 件足してください。",
        TOOL_REPLY_GUIDE,
      ),
      timestamp: Date.parse("2026-01-01T09:00:12.200Z"),
    },
  },
  {
    type: "message",
    id: "d2",
    parentId: "d1",
    timestamp: "2026-01-01T09:00:12.400Z",
    message: {
      role: "user",
      content: delegateReplyText(
        "w2:p2",
        "completed",
        "docs/quickstart.md の手順 3 を更新しました。",
      ),
      timestamp: Date.parse("2026-01-01T09:00:12.400Z"),
    },
  },
  {
    type: "message",
    id: "d3",
    parentId: "d2",
    timestamp: "2026-01-01T09:00:12.600Z",
    message: {
      role: "user",
      content: delegateReplyText("w2:p1", "blocked", "出力先のディレクトリを決めてから続けます。"),
      timestamp: Date.parse("2026-01-01T09:00:12.600Z"),
    },
  },
  // hwc の MCP で別のエージェントを起動した結果。
  ...piLaunchCall,
  {
    type: "message",
    id: "l1",
    parentId: "ta0",
    timestamp: "2026-01-01T09:00:12.800Z",
    message: {
      role: "toolResult",
      toolCallId: "launch-1",
      toolName: LAUNCH_AGENT_TOOL,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            launched: true,
            target: "w2:p2",
            agent: "pi",
            role: "調査",
            model: { provider: "example", id: "beam-small" },
            effort: "low",
          }),
        },
      ],
      timestamp: Date.parse("2026-01-01T09:00:12.800Z"),
    },
  },
  ...piToolEntries,
  // 編集の E2E 用に、添付の無い古い user 発言を 1 つ置く。
  {
    type: "message",
    id: "u3",
    parentId: "tr9",
    timestamp: "2026-01-01T09:00:13.000Z",
    message: {
      role: "user",
      content: "編集の動作を確認します。",
      timestamp: Date.parse("2026-01-01T09:00:13.000Z"),
    },
  },
  {
    type: "message",
    id: "a8",
    parentId: "u3",
    timestamp: "2026-01-01T09:00:14.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: [
            "わかりました。編集の確認をします。",
            "",
            "処理の流れは次のとおりです。",
            "",
            "```mermaid",
            "flowchart TD",
            "  start([開始]) --> input[入力を受け取る]",
            "  input --> check{入力は正しい？}",
            "  check -->|はい| save[(保存する)]",
            "  check -- いいえ --> retry[エラーを表示]",
            "  retry -.-> input",
            "  save --> done((完了))",
            "```",
            "",
            "横並びの流れと、戻り辺です。",
            "",
            "```mermaid",
            "flowchart LR",
            "  a[受付] --> b[一次対応] --> c[二次対応]",
            "  a --> c",
            "  c --> d[[記録]]",
            "  d --> a",
            "```",
            "",
            "長いラベルは折り返します。",
            "",
            "```mermaid",
            "flowchart TD",
            "  long[エージェントが長い説明を返したときの折り返しを確かめるための、とても長いノードラベル]",
            "```",
            "",
            "線種と両端の印、自己ループです。",
            "",
            "```mermaid",
            "flowchart TD",
            "  start[開始] <--> check{確認}",
            "  check --o wait[(待機)]",
            "  wait x--x done((終了))",
            "  done -.-> done",
            "  check == 取消 ==> done",
            "```",
            "",
            "下から上へ流れる図です。",
            "",
            "```mermaid",
            "flowchart BT",
            "  bottom[下] --> middle[中] --> top[上]",
            "```",
            "",
            "分岐と複数の戻り辺です。",
            "",
            "```mermaid",
            "flowchart TD",
            "  req[依頼] --> plan[計画]",
            "  plan --> impl[実装]",
            "  impl --> test[テスト]",
            "  test -->|OK| review[レビュー]",
            "  test -- NG --> impl",
            "  review -- 修正 --> impl",
            "  review -->|承認| done[完了]",
            "```",
            "",
            "縦に長い図は高さを抑えてスクロールします。",
            "",
            "```mermaid",
            "flowchart TD",
            "  n1[1] --> n2[2] --> n3[3] --> n4[4] --> n5[5] --> n6[6] --> n7[7] --> n8[8] --> n9[9]",
            "```",
            "",
            "横向きの図でも辺のラベルがノードに重ならないようにします。",
            "",
            "```mermaid",
            "flowchart LR",
            "  H[ホスト]",
            "  G[ゲスト]",
            "  P[PeerJS公開クラウド<br/>WSSシグナリング]",
            "  T[TURNリレー<br/>未設定]",
            "",
            "  H <-->|ID登録・SDP/ICE交換| P",
            "  G <-->|ID解決・SDP/ICE交換| P",
            "  H <==>|WebRTC DataChannel<br/>UDP/DTLS・STUNで直接到達できる場合| G",
            "  H -.->|直接到達できない場合| T",
            "  G -.-> T",
            "```",
            "",
            "未対応の図はコードのまま残します。",
            "",
            "```mermaid",
            "sequenceDiagram",
            "  Alice->>Bob: こんにちは",
            "  Bob-->>Alice: こんにちは",
            "```",
            "",
            "壊れた記法もコードのまま残します。",
            "",
            "```mermaid",
            "flowchart TD",
            "  broken[閉じていないラベル",
            "```",
          ].join("\n"),
        },
      ],
      model: "claude-sonnet-4-5",
      provider: "anthropic",
      timestamp: Date.parse("2026-01-01T09:00:14.000Z"),
    },
  },
  // hwc の編集 capability。mypi の拡張がセッション開始時に 1 回だけ追記する形を模す。
  {
    type: "custom",
    id: "cap-1",
    parentId: "a8",
    timestamp: "2026-01-01T09:00:15.000Z",
    customType: "hwc-capabilities",
    data: { v: 1, rewind: true },
  },
];

const sessionLines = [sessionHeader, ...sessionEntries].map((line) => JSON.stringify(line));

const outputs: Record<string, string> = {
  "w1:p1": "dev@example ~/work/acme-dashboard  feat/empty-state ❯ pi\n",
  "w1:p2": [
    "dev@example ~/work/acme-dashboard  feat/empty-state ❯ bun run dev",
    "",
    "\u001b[36m  VITE v7.1.0\u001b[0m  ready in 210 ms",
    "",
    "\u001b[38;2;222;224;225m  truecolor #dee0e1\u001b[0m  follows the theme",
    "",
    "  \u001b[32m➜\u001b[0m  \u001b[1mLocal:\u001b[0m   \u001b[34mhttp://localhost:{port}/\u001b[0m",
    "  \u001b[32m➜\u001b[0m  \u001b[1mNetwork:\u001b[0m use --host to expose",
    "",
  ].join("\n"),
  "w1:p3": [
    "codex · review",
    "",
    "- EmptyState の分岐は items.length === 0 で揃っています",
    "- 空のときの余白は 24px で、他のカードと一致",
    "- 追加のテストは 1 本で足ります",
    "",
  ].join("\n"),
  "w2:p1": [
    "claude · docs",
    "",
    "docs/quickstart.md の手順が古いままです。",
    "- セットアップのコマンドを bun に更新",
    "- スクリーンショットの alt を追加",
    "",
    "続けてよいか確認してください。",
    "",
  ].join("\n"),
  // transcript を消したときに、端末出力へ戻ったことを見分ける画面。
  "w2:p2": [
    "claude · quickstart",
    "",
    "docs/quickstart.md の手順を確認しました。",
    "- セットアップのコマンドが古い",
    "- スクリーンショットの alt が空",
    "",
    "› ",
  ].join("\n"),
  "w4:p1": [
    "codex · review",
    "",
    "- チェックアウトの別スペースでも空状態は同じです",
    "- 余白とテストは feat/empty-state の変更と揃っています",
    "",
  ].join("\n"),
  "w4:p2": ["dev@example ~/work/acme-dashboard-checks  worktree/review-checks ❯", ""].join("\n"),
  "w3:p1": [
    "dev@example ~/work/scratch ❯ ls",
    "notes.md  todo.md",
    "dev@example ~/work/scratch ❯",
    "",
  ].join("\n"),
};
