import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ensureSystemPromptFile, herdrNoteText } from "./herdr-note";

let root = "";

const mcpCases = [
  ["off", false],
  ["on", true],
] as const;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hwc-herdr-note-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

test.each(mcpCases)(
  "writes a private note with waiting guidance and optional delegation guidance when MCP is %s",
  async (_mode, mcpInjected) => {
    const path = await ensureSystemPromptFile(root, null, mcpInjected);
    const note = readFileSync(path, "utf8");

    expect(dirname(path)).toBe(join(root, "system-prompts"));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(note).toStartWith("You are running inside a Herdr pane.");
    expect(note).toContain("Omit `--wait` from `herdr agent prompt`");
    expect(note).toContain("including by polling");
    expect(note).toContain("`herdr agent get` or `herdr pane read`");
    if (mcpInjected) {
      expect(note).toMatch(/`list_roles`.*`role`.*`launch_agent`.*`delegate`/);
    } else {
      expect(note).not.toContain("`list_roles`");
    }
  },
);

test.each(mcpCases)(
  "the note file holds exactly the note text for the launch when MCP is %s",
  async (_mode, mcpInjected) => {
    const path = await ensureSystemPromptFile(root, null, mcpInjected);
    expect(readFileSync(path, "utf8")).toBe(herdrNoteText(null, mcpInjected));
  },
);

test("keeps the role before the note and reuses its file when MCP switches on, off, then on", async () => {
  const role = join(root, "role.md");
  const roleText = "- コードは変更しない\n- 指摘だけを返す";
  writeFileSync(role, roleText);

  const on = await ensureSystemPromptFile(root, role, true);
  const inode = statSync(on).ino;
  const off = await ensureSystemPromptFile(root, role, false);
  expect(off).not.toBe(on);
  expect(statSync(on).ino).toBe(inode);

  const onAgain = await ensureSystemPromptFile(root, role, true);
  expect(onAgain).toBe(on);
  expect(statSync(onAgain).ino).toBe(inode);

  for (const [mcpInjected, path] of [
    [true, on],
    [false, off],
  ] as const) {
    const note = readFileSync(await ensureSystemPromptFile(root, null, mcpInjected), "utf8");
    const text = readFileSync(path, "utf8");
    expect(text).toBe(`${roleText}\n\n${note}`);
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 32);
    expect(basename(path)).toBe(`${hash}.md`);
  }
});

// 本文の落ちたノートだけを返すと、呼び出し側は選ばれた指示が付いたと思ってしまう。
test.each(mcpCases)(
  "rejects instead of dropping the role prompt when it cannot be read and MCP is %s",
  async (_mode, mcpInjected) => {
    await expect(
      ensureSystemPromptFile(root, join(root, "missing.md"), mcpInjected),
    ).rejects.toThrow();
  },
);

// 選んだ文面を連結したファイルの名前が、読めない別のものに取られていても、黙って使わない。
test("refuses a combined file whose name is taken by something that cannot be read", async () => {
  const roleText = "- 指摘だけを返す";
  const role = join(root, "role.md");
  writeFileSync(role, roleText);
  const text = herdrNoteText(roleText, false);
  const name = createHash("sha256").update(text).digest("hex").slice(0, 32);
  mkdirSync(join(root, "system-prompts"), { recursive: true });
  symlinkSync(join(root, "gone"), join(root, "system-prompts", `${name}.md`));

  await expect(ensureSystemPromptFile(root, role, false)).rejects.toThrow();
});
