import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeOpencodeDb } from "./fixtures/opencode-db";
import { E2E_OPENCODE_GO_KEY, STARTUP_MODELS, e2eUsageDir } from "./fixtures/scenario";

const GO_PATH_PREFIX = "/inference/";
const GO_USAGE_PATH = "/inference/go/v1/usage";

export async function startFakeOpencode(root: string) {
  const password = "e2e-only";
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`;
  const usageDirectory = e2eUsageDir(root);
  const sessions = new Map<string, { id: string; model: unknown; location: unknown }>();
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
      if (session) return Response.json({ data: path.endsWith("/context") ? [] : session });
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
