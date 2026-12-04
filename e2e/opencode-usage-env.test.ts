import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeOpencodeDb, type OpencodeCredential } from "./fixtures/opencode-db";
import { E2E_OPENCODE_GO_KEY } from "./fixtures/scenario";
import { opencodeUsageEnv } from "./opencode-usage-env";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true });
});

const URL_OK = "http://127.0.0.1:31002/inference/go/v1/usage";
const fixtureCredential = (key: unknown = E2E_OPENCODE_GO_KEY): OpencodeCredential => ({
  integrationId: "opencode",
  value: { type: "key", key },
});

// credentials が文字列なら、データベースではない中身をそのまま置く。null は置かない。
async function fixture(credentials: OpencodeCredential[] | string | null = [fixtureCredential()]) {
  const root = await mkdtemp(join(tmpdir(), "hwc-e2e-guard-"));
  roots.push(root);
  await mkdir(join(root, "opencode"));
  const dbPath = join(root, "opencode", "opencode.db");
  if (typeof credentials === "string") await writeFile(dbPath, credentials);
  else if (credentials !== null) writeOpencodeDb(dbPath, credentials);
  return { root, dbPath };
}

test("a fake url and a fake database give the two overrides and an empty data home", async () => {
  const { root, dbPath } = await fixture();
  const env = await opencodeUsageEnv({ root, url: URL_OK, dbPath });
  expect(env).toEqual({
    HWC_OPENCODE_USAGE_URL: URL_OK,
    HWC_OPENCODE_DB: dbPath,
    XDG_DATA_HOME: join(root, "xdg-data"),
  });
  expect(await readdir(env.XDG_DATA_HOME)).toEqual([]);
});

test("it refuses to start unless both the url and the database are there", async () => {
  const { root, dbPath } = await fixture();
  const missing = await fixture(null);
  for (const source of [
    { url: undefined, dbPath },
    { url: URL_OK, dbPath: undefined },
    { url: undefined, dbPath: undefined },
    { url: URL_OK, dbPath: missing.dbPath },
  ]) {
    await expect(opencodeUsageEnv({ root, ...source })).rejects.toThrow();
  }
  await expect(opencodeUsageEnv({ ...missing, url: URL_OK })).rejects.toThrow();
});

test("it refuses a url that is not the fake service on 127.0.0.1 over http", async () => {
  const { root, dbPath } = await fixture();
  for (const url of [
    "https://opencode.ai/inference/go/v1/usage",
    "https://127.0.0.1:31002/inference/go/v1/usage",
    "http://localhost:31002/inference/go/v1/usage",
    "http://192.0.2.10:31002/inference/go/v1/usage",
    "http://example.com/inference/go/v1/usage",
    "not a url",
    "",
  ]) {
    await expect(opencodeUsageEnv({ root, url, dbPath })).rejects.toThrow();
  }
});

test("it refuses a database that is outside the root or holds any key but the fixture key", async () => {
  const outside = await fixture();
  const other = await fixture();
  await expect(
    opencodeUsageEnv({ root: other.root, url: URL_OK, dbPath: outside.dbPath }),
  ).rejects.toThrow();
  for (const credentials of [
    [fixtureCredential("a-real-looking-key")],
    [{ integrationId: "opencode", value: { type: "key" } }],
    // 本物のキーが 1 行でも混ざれば、fixture のキーがあっても拒否する。
    [fixtureCredential(), fixtureCredential("a-real-looking-key")],
    // active や integration で絞らず、全部の行を見る。
    [fixtureCredential(), { ...fixtureCredential("a-real-looking-key"), active: 0 }],
    [fixtureCredential(), { integrationId: "other", value: { type: "key", key: "a-real-key" } }],
    [],
    [{ integrationId: "opencode", value: "{ broken" }],
    [{ integrationId: "opencode", value: "null" }],
    "not a database",
    "",
  ]) {
    const { root, dbPath } = await fixture(credentials);
    await expect(opencodeUsageEnv({ root, url: URL_OK, dbPath })).rejects.toThrow();
  }
});

test("a refusal leaves no data home behind", async () => {
  const { root, dbPath } = await fixture([fixtureCredential("real")]);
  await expect(opencodeUsageEnv({ root, url: URL_OK, dbPath })).rejects.toThrow();
  expect(await readdir(root)).toEqual(["opencode"]);
});
