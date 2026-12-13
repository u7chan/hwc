import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEndpointsFiles, createEndpointsStore, readEndpointKey } from "./endpoints";

const KEY = "sk-example-plaintext-0001";
const URL = "https://api.example.com";

let root: string;
let id: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "hwc-endpoint-key-"));
  const store = createEndpointsStore(createEndpointsFiles(root));
  store.create({ name: "テスト", url: URL, key: KEY, models: [{ id: "model", efforts: [] }] });
  id = store.list()[0]!.id;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function runHelper(...args: string[]) {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "endpoint-key.ts"), ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

test("the helper prints only the key of the endpoint it was started for", async () => {
  expect(await runHelper(root, id, URL)).toEqual({ stdout: KEY, stderr: "", code: 0 });
});

test("a pane started before the URL changed is not given the key", async () => {
  const store = createEndpointsStore(createEndpointsFiles(root));
  store.update(id, {
    name: "テスト",
    url: "https://other.example.com",
    key: "sk-example-plaintext-0002",
    models: [{ id: "model", efforts: [] }],
  });

  const result = await runHelper(root, id, URL);

  expect(result.code).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("not available");
  expect(result.stderr).not.toContain("sk-example");
});

test("reading a key creates no file when the secret is gone", async () => {
  await rm(join(root, "endpoints.key"));

  expect(readEndpointKey(createEndpointsFiles(root), id, URL)).toBeNull();
  await expect(stat(join(root, "endpoints.key"))).rejects.toThrow();
});

test("an unknown endpoint has no key", () => {
  expect(readEndpointKey(createEndpointsFiles(root), "0000", URL)).toBeNull();
});
