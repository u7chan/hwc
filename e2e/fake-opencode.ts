import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeOpencodeDb } from "./fixtures/opencode-db";
import {
  E2E_OPENCODE_GO_KEY,
  OPENCODE_ASK_SESSION,
  STARTUP_MODELS,
  e2eUsageDir,
} from "./fixtures/scenario";

const GO_PATH_PREFIX = "/inference/";
const GO_USAGE_PATH = "/inference/go/v1/usage";

type FormState = { id: string; sessionID: string; state: "pending" | "answered" };

// 実機（OpenCode 2.5.1）の question が作る form と同じ形。選択肢の value は label と同じ。
function askForm(): Record<string, unknown> {
  return {
    id: "frm_e2e_ask",
    sessionID: OPENCODE_ASK_SESSION,
    title: "Questions",
    metadata: { kind: "question", tool: { messageID: "msg_e2e", id: "call_e2e" } },
    fields: [
      {
        key: "q0",
        title: "進め方",
        description: "どの方針で進めますか?",
        type: "string",
        options: [
          {
            value: "最小の変更 (推奨)",
            label: "最小の変更 (推奨)",
            description: "今ある画面に手を入れるだけにする",
          },
          { value: "全体を見直す", label: "全体を見直す", description: "構成から組み直す" },
          { value: "後で決める", label: "後で決める" },
        ],
        custom: true,
      },
      {
        key: "q1",
        title: "確認する観点",
        description: "確認したい観点はどれですか?",
        type: "multiselect",
        options: [
          { value: "表示", label: "表示" },
          { value: "操作", label: "操作" },
          { value: "文言", label: "文言" },
        ],
        custom: true,
      },
    ],
  };
}

// answered は、質問に答えが届いて、ペインの状態を blocked から戻すために呼ぶ。
export async function startFakeOpencode(
  root: string,
  hooks: { answered?: (sessionId: string) => void } = {},
) {
  const password = "e2e-only";
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  const usageDirectory = e2eUsageDir(root);
  const sessions = new Map<string, { id: string; model: unknown; location: unknown }>();
  // 質問の form。実サービスと同じく、答えが届くと保留の一覧から消える。
  const forms = new Map<string, { detail: Record<string, unknown>; state: FormState["state"] }>();
  const answers: unknown[] = [];
  sessions.set(OPENCODE_ASK_SESSION, {
    id: OPENCODE_ASK_SESSION,
    model: { id: "beam-small", providerID: "example", variant: "eco" },
    location: { directory: join(root, "work", "scratch") },
  });
  const ask = askForm();
  forms.set(String(ask.id), { detail: ask, state: "pending" });
  const instructions = new Map<string, Map<string, unknown>>();

  // OpenCode Go の利用枠。サービスの Basic 認証とは別に、素の Authorization のキーだけを見る。
  // 応答は毎回ファイルから読み、呼び出しは path だけを記録する（キーは記録しない）。リダイレクトを
  // 追う BFF が見えるよう、`GO_USAGE_PATH` 以外でも、`/inference/` 配下は本文を返して記録する。
  async function goUsage(request: Request, path: string) {
    await appendFile(join(usageDirectory, "calls.log"), `opencode-go ${path}\n`);
    if (request.headers.get("authorization") !== E2E_OPENCODE_GO_KEY) {
      return new Response(null, { status: 401 });
    }
    const control = (await Bun.file(join(usageDirectory, "opencode-go-status.json"))
      .json()
      .catch(() => ({}))) as { status?: number; location?: string };
    // リダイレクト先は常に 200 にして、追った BFF には値が出るようにする。
    const status = path === GO_USAGE_PATH ? (control.status ?? 200) : 200;
    if (status !== 200) {
      return new Response(null, {
        status,
        headers: control.location === undefined ? {} : { Location: control.location },
      });
    }
    return new Response(await readFile(join(usageDirectory, "opencode-go-usage.json")), {
      headers: { "content-type": "application/json" },
    });
  }

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path.startsWith(GO_PATH_PREFIX)) return goUsage(request, path);
      if (request.headers.get("authorization") !== authorization)
        return new Response(null, { status: 401 });
      if (path === "/api/model") {
        return Response.json({
          data: STARTUP_MODELS.map(({ provider, id, efforts }) => ({
            id,
            providerID: provider,
            enabled: true,
            limit: { context: 200_000 },
            variants: efforts.opencode.map((id) => ({ id })),
          })),
        });
      }
      if (path === "/api/session" && request.method === "POST") {
        const body = (await request.json()) as { model: unknown; location: unknown };
        const id = `ses_e2e_${sessions.size + 1}`;
        const session = { id, model: body.model, location: body.location };
        sessions.set(id, session);
        return Response.json({ data: session });
      }
      // 実 API の指示エントリ。足した本文を、手順の中で GET して確かめる。
      const entry =
        /^\/api\/experimental\/session\/([^/]+)\/instructions\/entries(?:\/([^/]+))?$/.exec(path);
      if (entry !== null && sessions.has(entry[1] ?? "")) {
        const held = instructions.get(entry[1] ?? "") ?? new Map<string, unknown>();
        if (request.method === "PUT" && entry[2] !== undefined) {
          held.set(entry[2], ((await request.json()) as { value: unknown }).value);
          instructions.set(entry[1] ?? "", held);
          return new Response(null, { status: 204 });
        }
        if (request.method === "GET" && entry[2] === undefined) {
          return Response.json({ data: [...held].map(([key, value]) => ({ key, value })) });
        }
      }
      // 実 API の form。保留の一覧と、reply（204。答え済みは 409、無い form は 404）。
      const form = /^\/api\/session\/([^/]+)\/form(?:\/([^/]+)\/reply)?$/.exec(path);
      if (form !== null && sessions.has(form[1] ?? "")) {
        const sessionId = form[1] ?? "";
        if (request.method === "GET" && form[2] === undefined) {
          return Response.json({
            data: [...forms.values()]
              .filter((held) => held.state === "pending" && held.detail.sessionID === sessionId)
              .map((held) => held.detail),
          });
        }
        if (request.method === "POST" && form[2] !== undefined) {
          const held = forms.get(form[2]);
          if (held === undefined || held.detail.sessionID !== sessionId) {
            return Response.json({ _tag: "FormNotFoundError", id: form[2] }, { status: 404 });
          }
          if (held.state !== "pending") {
            return Response.json({ _tag: "FormAlreadySettledError", id: form[2] }, { status: 409 });
          }
          const body = (await request.json().catch(() => null)) as { answer?: unknown } | null;
          if (typeof body?.answer !== "object" || body.answer === null) {
            return Response.json({ _tag: "InvalidRequestError" }, { status: 400 });
          }
          held.state = "answered";
          answers.push(body.answer);
          // 手順の中で、届いた答えを読んで確かめる。
          await writeFile(join(root, "opencode", "form-answers.json"), JSON.stringify(answers));
          hooks.answered?.(sessionId);
          return new Response(null, { status: 204 });
        }
      }
      const id = path.split("/")[3] ?? "";
      const session = sessions.get(id);
      // 実 API（2.5.1）は本文を `model` で包み、variant を検証せずに保存する。
      if (session && request.method === "POST" && path.endsWith("/model")) {
        const body = (await request.json().catch(() => null)) as { model?: unknown } | null;
        if (typeof body?.model !== "object" || body.model === null) {
          return Response.json({ _tag: "InvalidRequestError" }, { status: 400 });
        }
        session.model = body.model;
        return new Response(null, { status: 204 });
      }
      if (session && request.method === "GET" && path.endsWith("/context")) {
        return Response.json({ data: id === OPENCODE_ASK_SESSION ? askConversation() : [] });
      }
      if (session) return Response.json({ data: session });
      return new Response(null, { status: 404 });
    },
  });
  await mkdir(join(root, "opencode"), { recursive: true });
  const service = JSON.stringify({ url: server.url.href, password });
  // 控えは架空の `opencode service start` が service.json へ戻す元（e2e/fake-opencode-cli.ts）。
  await Promise.all(
    ["service.json", "service.fixture.json"].map((name) =>
      writeFile(join(root, "opencode", name), service),
    ),
  );
  // OpenCode の opencode.db の形。BFF は取得のたびに読むので、手順の中で書き換えて未認証を再現する。
  const dbPath = join(root, "opencode", "opencode.db");
  writeOpencodeDb(dbPath, [
    { integrationId: "opencode", value: { type: "key", key: E2E_OPENCODE_GO_KEY } },
  ]);
  return {
    close: () => server.stop(true),
    usage: { url: new URL(GO_USAGE_PATH, server.url).href, dbPath },
  };
}

// 質問を出す前の会話。質問の form はツール呼び出しなので、会話には現れない。
function askConversation(): unknown[] {
  const model = { id: "beam-small", providerID: "example", variant: "eco" };
  return [
    {
      id: "msg_e2e_user",
      type: "user",
      text: "この画面の直し方を相談したい",
      files: [],
      agents: [],
      time: { created: Date.now() - 60_000 },
    },
    {
      id: "msg_e2e_agent",
      type: "assistant",
      agent: "build",
      model,
      content: [{ type: "text", text: "進める前に、方針を 2 点だけ確認させてください。" }],
      time: { created: Date.now() - 30_000 },
    },
  ];
}
