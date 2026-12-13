import { expect, test } from "bun:test";
import { createTestApp } from "./app.test-helpers";
import { createEndpointsStore } from "./endpoints";
import type { StateFile } from "./state-file";

const KEY = "sk-example-plaintext-0001";

const BODY = {
  name: "テスト接続先",
  url: "https://api.example.com",
  models: [{ id: "deepseek-v4.1-flash", efforts: ["low", "high"] }],
  key: KEY,
};

function memoryFile(fail: () => boolean = () => false): StateFile {
  let current: string | null = null;
  return {
    read: () => current,
    write: (raw) => {
      if (fail()) throw new Error("disk full");
      current = raw;
    },
  };
}

function setup(fail?: () => boolean) {
  const endpoints = createEndpointsStore({ data: memoryFile(fail), secret: memoryFile() });
  return createTestApp({ endpoints });
}

function send(method: "POST" | "PUT", body: unknown): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

type Listed = { endpoints: { id: string; keyHint: string | null }[] };

test("接続先の追加・更新・削除は一覧を返し、キーは返さない", async () => {
  const { app } = setup();

  const created = await app.request("/api/endpoints", send("POST", BODY));
  const createdText = await created.text();
  const { id } = (JSON.parse(createdText) as Listed).endpoints[0]!;
  const read = await app.request("/api/endpoints");
  const readText = await read.text();

  expect(created.status).toBe(200);
  expect(read.headers.get("cache-control")).toBe("no-store");
  expect(createdText + readText).not.toContain(KEY);
  expect((JSON.parse(readText) as Listed).endpoints).toMatchObject([{ keyHint: "…0001" }]);

  const updated = await app.request(
    `/api/endpoints/${id}`,
    send("PUT", { ...BODY, name: "改名", key: null }),
  );
  expect(await updated.json()).toMatchObject({ endpoints: [{ id, name: "改名" }] });

  const removed = await app.request(`/api/endpoints/${id}`, { method: "DELETE" });
  expect(await removed.json()).toEqual({ endpoints: [] });
});

test.each([
  [{ ...BODY, url: "http://api.example.com" }, 400, "invalid_url"],
  [{ ...BODY, url: `https://api.example.com/${"あ".repeat(60)}` }, 400, "invalid_url"],
  [{ ...BODY, key: null }, 400, "key_required"],
  [[], 400, "invalid_request"],
])("条件を満たさない追加は理由を返し、キーを含めない", async (body, status, error) => {
  const { app } = setup();

  const response = await app.request("/api/endpoints", send("POST", body));

  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error });
});

test("重複は 409、無い id は 404 を返す", async () => {
  const { app } = setup();
  await app.request("/api/endpoints", send("POST", BODY));

  const duplicate = await app.request("/api/endpoints", send("POST", BODY));
  const missing = await app.request("/api/endpoints/none", { method: "DELETE" });

  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toEqual({ error: "duplicate_name" });
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "not_found" });
});

test("書き込めなければ 500 を返し、一覧を変えない", async () => {
  const { app } = setup(() => true);

  const response = await app.request("/api/endpoints", send("POST", BODY));

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(await (await app.request("/api/endpoints")).json()).toEqual({ endpoints: [] });
});

test("JSON でない追加は受けない", async () => {
  const { app } = setup();

  const response = await app.request("/api/endpoints", {
    method: "POST",
    body: JSON.stringify(BODY),
  });

  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(await (await app.request("/api/endpoints")).json()).toEqual({ endpoints: [] });
});
