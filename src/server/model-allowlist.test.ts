import { expect, test } from "bun:test";
import {
  createModelAllowlistStore,
  modelAllowlistPath,
  type ModelAllowlistFile,
} from "./model-allowlist";

function memoryFile(
  initial: string | null = null,
): ModelAllowlistFile & { raw: () => string | null } {
  let stored = initial;
  return {
    read: () => stored,
    write: (raw) => {
      stored = raw;
    },
    raw: () => stored,
  };
}

test("the file sits next to the other settings", () => {
  expect(modelAllowlistPath("/state")).toBe("/state/model-allowlist.json");
});

test("saving one agent keeps the others and writes the whole file", () => {
  const file = memoryFile();
  const store = createModelAllowlistStore(file);

  store.set("pi", ["example/beam"]);
  store.set("claude", ["claude/opus"]);

  expect(store.allowed("pi")).toEqual(["example/beam"]);
  expect(store.allowed("codex")).toBeNull();
  expect(JSON.parse(file.raw() ?? "")).toEqual({
    pi: ["example/beam"],
    claude: ["claude/opus"],
  });
});

test("null removes the agent entry instead of saving an empty list", () => {
  const file = memoryFile();
  const store = createModelAllowlistStore(file);
  store.set("pi", ["example/beam"]);

  store.set("pi", null);

  expect(store.get()).toEqual({});
  expect(store.allowed("pi")).toBeNull();
  expect(JSON.parse(file.raw() ?? "")).toEqual({});
});

test("a broken file starts unrestricted, and a broken entry does not hide the rest", () => {
  expect(createModelAllowlistStore(memoryFile("{")).get()).toEqual({});
  expect(createModelAllowlistStore(memoryFile('{"pi":[],"claude":["claude/opus"]}')).get()).toEqual(
    { claude: ["claude/opus"] },
  );
});

test("the stored value is not pruned when the catalog changes", () => {
  const file = memoryFile('{"pi":["gone/model","example/beam"]}');
  const store = createModelAllowlistStore(file);

  store.set("pi", ["example/beam", "gone/model"]);

  expect(store.allowed("pi")).toEqual(["example/beam", "gone/model"]);
});
