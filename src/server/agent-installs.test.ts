import { expect, test } from "bun:test";
import { createAgentInstallReader } from "./agent-installs";

test("an agent is installed when its kind resolves to an executable", () => {
  const found = new Set(["pi", "codex"]);
  const read = createAgentInstallReader((command) =>
    found.has(command) ? `/bin/${command}` : null,
  );

  expect(read()).toEqual({ pi: true, claude: false, codex: true, opencode: false, agy: false });
});

test("the PATH is looked up on every read, so a CLI installed later shows up without a restart", () => {
  const found = new Set<string>();
  const read = createAgentInstallReader((command) =>
    found.has(command) ? `/bin/${command}` : null,
  );

  expect(read().agy).toBe(false);
  found.add("agy");
  expect(read().agy).toBe(true);
});

test("the default lookup follows the PATH at call time, not the one the process started with", () => {
  const original = process.env.PATH;
  try {
    process.env.PATH = "/nonexistent";
    expect(Object.values(createAgentInstallReader()())).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  } finally {
    process.env.PATH = original;
  }
});
