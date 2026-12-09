import { expect, test } from "bun:test";
import { modelKey } from "./agents";
import {
  allowedModelsFor,
  isAllowedModelKey,
  isModelAllowed,
  parseAllowedModels,
  parseModelAllowlist,
} from "./model-allowlist";

test("a key is a provider and an id, split at the first slash", () => {
  expect(isAllowedModelKey("example/beam")).toBe(true);
  expect(isAllowedModelKey("example/@demo/beam-small")).toBe(true);
  expect(isAllowedModelKey("example/")).toBe(false);
  expect(isAllowedModelKey("/beam")).toBe(false);
  expect(isAllowedModelKey("--help/beam")).toBe(false);
  expect(isAllowedModelKey("example/beam extra")).toBe(false);
  expect(isAllowedModelKey(1)).toBe(false);
});

test("an empty list is refused instead of meaning nothing may run", () => {
  expect(parseAllowedModels([])).toBeNull();
  expect(parseAllowedModels(["example/beam"])).toEqual(["example/beam"]);
  expect(parseAllowedModels(["example/beam", "example/beam"])).toEqual(["example/beam"]);
  expect(parseAllowedModels(["example/beam", "broken"])).toBeNull();
  expect(parseAllowedModels(null)).toBeNull();
  expect(parseAllowedModels("example/beam")).toBeNull();
});

test("a broken agent entry is dropped and the others are kept", () => {
  expect(
    parseModelAllowlist({
      pi: ["example/beam"],
      codex: [],
      claude: ["claude/opus", "claude/opus"],
      shell: ["example/beam"],
      agy: "example/beam",
    }),
  ).toEqual({ pi: ["example/beam"], claude: ["claude/opus"] });
  expect(parseModelAllowlist(null)).toEqual({});
  expect(parseModelAllowlist([{ pi: ["example/beam"] }])).toEqual({});
});

test("an agent without an entry is unrestricted", () => {
  const allowlist = { pi: ["example/beam"] };
  const beam = { provider: "example", id: "beam" };
  const other = { provider: "example", id: "other" };
  expect(allowedModelsFor(allowlist, "pi")).toEqual(["example/beam"]);
  expect(allowedModelsFor(allowlist, "codex")).toBeNull();
  expect(isModelAllowed(allowedModelsFor(allowlist, "pi"), beam)).toBe(true);
  expect(isModelAllowed(allowedModelsFor(allowlist, "pi"), other)).toBe(false);
  expect(isModelAllowed(allowedModelsFor(allowlist, "codex"), other)).toBe(true);
  expect(modelKey(beam)).toBe("example/beam");
});
