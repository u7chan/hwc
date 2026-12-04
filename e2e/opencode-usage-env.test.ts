import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E2E_OPENCODE_GO_KEY } from "./fixtures/scenario";
import { opencodeUsageEnv } from "./opencode-usage-env";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true });
});

const URL_OK = "http://127.0.0.1:31002/inference/go/v1/usage";

async function fixture(
  auth: unknown = { "opencode-go": { type: "api", key: E2E_OPENCODE_GO_KEY } },
) {
  const root = await mkdtemp(join(tmpdir(), "hwc-e2e-guard-"));
  roots.push(root);
  await mkdir(join(root, "opencode"));
  const authPath = join(root, "opencode", "auth.json");
  if (auth !== null)
    await writeFile(authPath, typeof auth === "string" ? auth : JSON.stringify(auth));
  return { root, authPath };
}

test("a fake url and a fake auth file give the two overrides and an empty data home", async () => {
  const { root, authPath } = await fixture();
  const env = await opencodeUsageEnv({ root, url: URL_OK, authPath });
  expect(env).toEqual({
    HWC_OPENCODE_USAGE_URL: URL_OK,
    HWC_OPENCODE_AUTH: authPath,
    XDG_DATA_HOME: join(root, "xdg-data"),
  });
  expect(await readdir(env.XDG_DATA_HOME)).toEqual([]);
});

test("it refuses to start unless both the url and the auth file are there", async () => {
  const { root, authPath } = await fixture();
  const missing = await fixture(null);
  for (const source of [
    { url: undefined, authPath },
    { url: URL_OK, authPath: undefined },
    { url: undefined, authPath: undefined },
    { url: URL_OK, authPath: missing.authPath },
  ]) {
    await expect(opencodeUsageEnv({ root, ...source })).rejects.toThrow();
  }
  await expect(opencodeUsageEnv({ ...missing, url: URL_OK })).rejects.toThrow();
});

test("it refuses a url that is not the fake service on 127.0.0.1 over http", async () => {
  const { root, authPath } = await fixture();
  for (const url of [
    "https://opencode.ai/inference/go/v1/usage",
    "https://127.0.0.1:31002/inference/go/v1/usage",
    "http://localhost:31002/inference/go/v1/usage",
    "http://192.0.2.10:31002/inference/go/v1/usage",
    "http://example.com/inference/go/v1/usage",
    "not a url",
    "",
  ]) {
    await expect(opencodeUsageEnv({ root, url, authPath })).rejects.toThrow();
  }
});

test("it refuses an auth file that is outside the root or holds any key but the fixture key", async () => {
  const outside = await fixture();
  const other = await fixture();
  await expect(
    opencodeUsageEnv({ root: other.root, url: URL_OK, authPath: outside.authPath }),
  ).rejects.toThrow();
  for (const auth of [
    { "opencode-go": { type: "api", key: "a-real-looking-key" } },
    { "opencode-go": { type: "api" } },
    { other: { type: "api", key: E2E_OPENCODE_GO_KEY } },
    "{ broken",
    "null",
    [],
  ]) {
    const { root, authPath } = await fixture(auth);
    await expect(opencodeUsageEnv({ root, url: URL_OK, authPath })).rejects.toThrow();
  }
});

test("a refusal leaves no data home behind", async () => {
  const { root, authPath } = await fixture({ "opencode-go": { type: "api", key: "real" } });
  await expect(opencodeUsageEnv({ root, url: URL_OK, authPath })).rejects.toThrow();
  expect(await readdir(root)).toEqual(["opencode"]);
});
