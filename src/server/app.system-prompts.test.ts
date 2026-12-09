import { describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestApp } from "./app.test-helpers";
import {
  BUILTIN_PROMPTS,
  defaultSystemPromptList,
  type SystemPrompt,
  type SystemPromptList,
} from "../shared/system-prompts";
import { ensureAgyLaunchArgs } from "./agy-mcp";
import { ensureSystemPromptFile } from "./herdr-note";
import { ensureRolePromptFile } from "./role-prompt-file";
import { createSystemPromptsStore } from "./system-prompts";

const BUILTIN = BUILTIN_PROMPTS[0];
const MINE: SystemPrompt = { id: "mine", name: "レビュー口調", body: "Be terse.", enabled: true };

function listOf(extra: SystemPrompt[], defaultId: string | null = null): SystemPromptList {
  return { prompts: [...defaultSystemPromptList().prompts, ...extra], defaultId };
}

function createFakePrompts(initial: SystemPromptList, fail: () => boolean = () => false) {
  const store = createSystemPromptsStore({
    read: () => JSON.stringify(initial),
    write: () => {
      if (fail()) throw new Error("disk full");
    },
  });
  return store;
}

function putJson(body: unknown): RequestInit {
  return {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function postAgent(app: ReturnType<typeof createTestApp>["app"], body: unknown) {
  return app.request("/api/panes/w1:p1/agent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("/api/system-prompts", () => {
  test("GET starts with the built-in prompt and no default, without caching", async () => {
    const { app } = createTestApp({ systemPrompts: createFakePrompts(defaultSystemPromptList()) });

    const response = await app.request("/api/system-prompts");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(defaultSystemPromptList());
  });

  test("PUT replaces the whole list, including the default, and returns it", async () => {
    const systemPrompts = createFakePrompts(defaultSystemPromptList());
    const { app } = createTestApp({ systemPrompts });
    const next = listOf([MINE], MINE.id);

    const response = await app.request("/api/system-prompts", putJson(next));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(next);
    expect(systemPrompts.get()).toEqual(next);
  });

  test("PUT refuses a list without the built-in prompt, which would delete it", async () => {
    const systemPrompts = createFakePrompts(defaultSystemPromptList());
    const { app } = createTestApp({ systemPrompts });

    const response = await app.request(
      "/api/system-prompts",
      putJson({ prompts: [MINE], defaultId: null }),
    );

    expect(response.status).toBe(400);
    expect(systemPrompts.get()).toEqual(defaultSystemPromptList());
  });

  test("PUT keeps the old list when the file cannot be written", async () => {
    const systemPrompts = createFakePrompts(defaultSystemPromptList(), () => true);
    const { app } = createTestApp({ systemPrompts });

    const response = await app.request("/api/system-prompts", putJson(listOf([MINE])));

    expect(response.status).toBe(500);
    expect(systemPrompts.get()).toEqual(defaultSystemPromptList());
  });
});

describe("POST /api/panes/:id/agent with a system prompt", () => {
  function launch(list: SystemPromptList, options: { launchLog?: (line: string) => void } = {}) {
    const started: Array<{ kind: string; args?: string[] }> = [];
    const rolePromptFile = mock((_prompt: string) => "/state/role-prompts/chosen.md");
    const systemPrompt = mock(
      async (_roleFile: string | null, _mcp: boolean) => "/state/system-prompts/combined.md",
    );
    const { app } = createTestApp({
      panes: {
        startAgent: async (options) => {
          started.push(options);
        },
      },
      systemPrompts: createFakePrompts(list),
      rolePromptFile,
      systemPrompt,
      ...options,
    });
    return { app, started, rolePromptFile, systemPrompt };
  }

  test("hands Claude the chosen body as a file, merged with the Herdr note", async () => {
    const { app, started, rolePromptFile, systemPrompt } = launch(listOf([MINE]));

    const response = await postAgent(app, { agent: "claude", promptId: MINE.id });

    expect(response.status).toBe(200);
    expect(rolePromptFile).toHaveBeenCalledWith(MINE.body);
    expect(systemPrompt).toHaveBeenCalledWith("/state/role-prompts/chosen.md", false);
    expect(started[0]?.args).toEqual([
      "--append-system-prompt-file",
      "/state/system-prompts/combined.md",
    ]);
  });

  test("hands Codex the body inline, ahead of the Herdr note", async () => {
    const { app, started, rolePromptFile } = launch(listOf([MINE]));

    const response = await postAgent(app, { agent: "codex", promptId: MINE.id });

    expect(response.status).toBe(200);
    expect(rolePromptFile).not.toHaveBeenCalled();
    const instructions = started[0]?.args?.find((arg) => arg.startsWith("developer_instructions="));
    expect(instructions).toContain("Be terse.");
    expect(instructions?.indexOf("Be terse.")).toBeLessThan(
      instructions?.indexOf("You are running inside a Herdr pane") ?? -1,
    );
  });

  test("starts without a prompt when none is chosen, and never reads the list", async () => {
    const { app, started, rolePromptFile } = launch(listOf([MINE], MINE.id));

    const response = await postAgent(app, { agent: "claude" });

    expect(response.status).toBe(200);
    expect(rolePromptFile).not.toHaveBeenCalled();
    expect(started).toHaveLength(1);
  });

  test.each([
    ["a prompt that was deleted", "gone", listOf([MINE])],
    ["a prompt whose switch is off", MINE.id, listOf([{ ...MINE, enabled: false }])],
  ])("refuses %s instead of starting without it", async (_label, promptId, list) => {
    const { app, started } = launch(list);

    const response = await postAgent(app, { agent: "claude", promptId });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "prompt_unavailable" });
    expect(started).toHaveLength(0);
  });

  test("refuses a Codex launch whose arguments would not fit the command line", async () => {
    // 4 バイト文字は、文字数の上限に収まっても起動引数の 1 行を超えうる。
    const heavy = { ...MINE, body: "😀".repeat(700) };
    const { app, started } = launch(listOf([heavy]));

    const response = await postAgent(app, { agent: "codex", promptId: heavy.id });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "prompt_too_long" });
    expect(started).toHaveLength(0);
  });

  test("refuses when the prompt file cannot be written, rather than starting without it", async () => {
    const started: unknown[] = [];
    const { app } = createTestApp({
      panes: { startAgent: async (options) => void started.push(options) },
      systemPrompts: createFakePrompts(listOf([MINE])),
      rolePromptFile: () => {
        throw new Error("disk full");
      },
    });

    const response = await postAgent(app, { agent: "claude", promptId: MINE.id });

    expect(response.status).toBe(500);
    expect(started).toHaveLength(0);
  });

  // 同じ名前の既存のファイルが読めないとき、本文の落ちたノートだけで起動してはいけない。
  test("refuses to start when the prompt's file name is taken by an unreadable file", async () => {
    const root = mkdtempSync(join(tmpdir(), "hwc-prompt-launch-"));
    try {
      const hash = createHash("sha256").update(MINE.body).digest("hex").slice(0, 32);
      mkdirSync(join(root, "role-prompts"), { recursive: true });
      symlinkSync(join(root, "gone"), join(root, "role-prompts", `${hash}.md`));
      const started: unknown[] = [];
      const { app } = createTestApp({
        panes: { startAgent: async (options) => void started.push(options) },
        systemPrompts: createFakePrompts(listOf([MINE])),
        rolePromptFile: (body) => ensureRolePromptFile(root, body),
      });

      const response = await postAgent(app, { agent: "claude", promptId: MINE.id });

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "prompt_unavailable" });
      expect(started).toHaveLength(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // 確かめたあと、Herdr のノートを作るまでの間にファイルが消えても、本文なしのノートだけで起動しない。
  test.each(["claude", "pi", "agy"] as const)(
    "does not start %s when the prompt file vanishes before the note is prepared",
    async (agent) => {
      const root = mkdtempSync(join(tmpdir(), "hwc-prompt-vanish-"));
      try {
        const started: unknown[] = [];
        const vanishing = async (roleFile: string | null, mcp: boolean) => {
          if (roleFile !== null) rmSync(roleFile);
          return ensureSystemPromptFile(root, roleFile, mcp);
        };
        const { app } = createTestApp({
          panes: { startAgent: async (options) => void started.push(options) },
          systemPrompts: createFakePrompts(listOf([MINE])),
          rolePromptFile: (body) => ensureRolePromptFile(root, body),
          systemPrompt: vanishing,
          agyMcp: (roleFile, systemPrompt) =>
            ensureAgyLaunchArgs(root, null, roleFile, systemPrompt),
        });

        const response = await postAgent(app, { agent, promptId: MINE.id });

        expect(response.status).toBe(502);
        expect(await response.json()).toEqual({ error: "agent_start_failed" });
        expect(started).toHaveLength(0);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  test("logs one line per launch with the chosen prompt and a digest of its body", async () => {
    const lines: string[] = [];
    const { app } = launch(listOf([MINE]), { launchLog: (line) => lines.push(line) });

    await postAgent(app, { agent: "claude", promptId: MINE.id });
    await postAgent(app, { agent: "claude" });

    expect(lines).toEqual([
      expect.stringMatching(/^launch: pane=w1:p1 agent=claude prompt=mine sha=[0-9a-f]{12}$/),
      "launch: pane=w1:p1 agent=claude prompt=none",
    ]);
    // 本文はログに残さない。
    expect(lines.join("\n")).not.toContain(MINE.body);
  });

  test("uses the built-in text from the code when the built-in is chosen", async () => {
    const { app, rolePromptFile } = launch(defaultSystemPromptList());

    const response = await postAgent(app, { agent: "claude", promptId: BUILTIN.id });

    expect(response.status).toBe(200);
    expect(rolePromptFile).toHaveBeenCalledWith(BUILTIN.body);
  });
});
