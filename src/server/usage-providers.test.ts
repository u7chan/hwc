import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  createUsageProvidersFile,
  createUsageProvidersStore,
  usageProvidersPath,
} from "./usage-providers";

const allOn = { claude: true, codex: true, opencode: true, agy: true };

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "hwc-usage-providers-"));
  process.on("exit", () => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("a missing file shows every provider", () => {
  const store = createUsageProvidersStore(createUsageProvidersFile(createRoot()));
  expect(store.get()).toEqual(allOn);
});

test("a provider turned off stays off after a restart of the BFF", () => {
  const root = createRoot();
  const store = createUsageProvidersStore(createUsageProvidersFile(root));
  store.set("codex", false);
  store.set("agy", false);
  store.set("agy", true);

  const expected = { ...allOn, codex: false };
  expect(createUsageProvidersStore(createUsageProvidersFile(root)).get()).toEqual(expected);
  expect(JSON.parse(readFileSync(usageProvidersPath(root), "utf8"))).toEqual(expected);
  // 書き込みは一意な tmp を rename で置き換えるので、残骸を残さない。
  expect(readdirSync(root)).toEqual(["usage-providers.json"]);
});

test("a broken file falls back to showing every provider", () => {
  const root = createRoot();
  writeFileSync(usageProvidersPath(root), "{not json");
  expect(createUsageProvidersStore(createUsageProvidersFile(root)).get()).toEqual(allOn);
});

test("a failed write keeps the value in memory unchanged", () => {
  const store = createUsageProvidersStore({
    read: () => null,
    write: () => {
      throw new Error("disk full");
    },
  });
  expect(() => store.set("claude", false)).toThrow("disk full");
  expect(store.get()).toEqual(allOn);
});
