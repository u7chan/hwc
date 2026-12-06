import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensurePiMcpExtension, piMcpExtensionSource } from "./pi-mcp";

let stateRoot = "";

beforeEach(async () => {
  stateRoot = await mkdtemp(join(tmpdir(), "hwc-pi-mcp-"));
});

afterEach(async () => {
  await rm(stateRoot, { recursive: true, force: true });
});

test("piMcpExtensionSource registers hwc with direct exposure and the pane header placeholder", async () => {
  const source = piMcpExtensionSource("http://127.0.0.1:30000/mcp");
  const file = join(stateRoot, "extension.ts");
  await Bun.write(file, source);

  const mod = (await import(file)) as { default: (pi: unknown) => void };
  const calls: Array<{ name: string; config: unknown }> = [];
  mod.default({
    registerMcpServer: (name: string, config: unknown) => calls.push({ name, config }),
  });

  expect(calls).toEqual([
    {
      name: "hwc",
      config: {
        url: "http://127.0.0.1:30000/mcp",
        headers: { "X-Hwc-Pane": "${HERDR_PANE_ID}" },
        exposure: "direct",
        description: "hwc orchestration tools",
      },
    },
  ]);
});

test("ensurePiMcpExtension writes nothing and returns null when MCP is off", async () => {
  expect(await ensurePiMcpExtension(stateRoot, null)).toBeNull();
  expect(await readFile(join(stateRoot, "pi", "mcp-extension.ts"), "utf8").catch(() => null)).toBe(
    null,
  );
});

test("ensurePiMcpExtension writes the extension with 0600, keeps it when unchanged, and updates on URL change", async () => {
  const first = await ensurePiMcpExtension(stateRoot, { url: "http://127.0.0.1:30000/mcp" });
  expect(first).toBe(join(stateRoot, "pi", "mcp-extension.ts"));
  const before = await stat(first!);
  expect(before.mode & 0o777).toBe(0o600);
  expect(await readFile(first!, "utf8")).toBe(piMcpExtensionSource("http://127.0.0.1:30000/mcp"));

  // 同じ内容なら書き直さないが、権限は 0600 へ戻す。
  await chmod(first!, 0o644);
  const second = await ensurePiMcpExtension(stateRoot, { url: "http://127.0.0.1:30000/mcp" });
  expect(second).toBe(first);
  const unchanged = await stat(first!);
  expect(unchanged.mode & 0o777).toBe(0o600);
  expect(unchanged.mtimeMs).toBe(before.mtimeMs);

  await ensurePiMcpExtension(stateRoot, { url: "http://127.0.0.1:31000/mcp" });
  expect(await readFile(first!, "utf8")).toBe(piMcpExtensionSource("http://127.0.0.1:31000/mcp"));
});
