import { expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  claudeMcpConfigJson,
  claudeSettingsJson,
  ensureClaudeSettings,
  mcpEntranceUrl,
} from "./claude-settings";

test("every hook calls the same command with the sidecar and model-switch roots as arguments", () => {
  const settings = JSON.parse(
    claudeSettingsJson({
      runtime: "/opt/bun/bin/bun",
      script: "/srv/hwc/src/server/claude-hook.ts",
      root: "/var/state/hwc/claude/pending",
      switches: "/var/state/hwc/claude/model-switch",
      live: "/var/state/hwc/claude/live",
    }),
  );

  expect(Object.keys(settings.hooks).sort()).toEqual(
    [
      "PermissionRequest",
      "PostModelSwitch",
      "PostToolUse",
      "PostToolUseFailure",
      "PreModelSwitch",
      "PreToolUse",
      "SessionEnd",
      "Stop",
      "UserPromptSubmit",
    ].sort(),
  );
  const commands = new Set(
    Object.values<{ hooks: { type: string; command: string }[] }[]>(settings.hooks).flatMap(
      (entries) => entries.flatMap((entry) => entry.hooks.map((hook) => hook.command)),
    ),
  );
  expect([...commands]).toEqual([
    "'/opt/bun/bin/bun' '/srv/hwc/src/server/claude-hook.ts' '/var/state/hwc/claude/pending' '/var/state/hwc/claude/model-switch'",
  ]);
  expect(settings.env).toEqual({ HWC_CLAUDE_LIVE_DIR: "/var/state/hwc/claude/live" });
});

test("paths with spaces and quotes stay one word each", () => {
  const settings = JSON.parse(
    claudeSettingsJson({
      runtime: "/opt/my bun/bun",
      script: "/srv/it's/claude-hook.ts",
      root: "/var/state/pending",
      switches: "/var/state/switch",
      live: "/var/state/live",
    }),
  );

  expect(settings.hooks.Stop[0].hooks[0].command).toBe(
    `'/opt/my bun/bun' '/srv/it'\\''s/claude-hook.ts' '/var/state/pending' '/var/state/switch'`,
  );
});

test("the settings file is written under the state directory and left alone when unchanged", async () => {
  const stateRoot = await mkdtemp(join(tmpdir(), "hwc-claude-settings-"));
  try {
    const launch = await ensureClaudeSettings(stateRoot);

    expect(launch.settings).toBe(join(stateRoot, "claude", "settings.json"));
    expect(launch.pluginDir?.endsWith("/claude-mod")).toBe(true);
    const settings = JSON.parse(await readFile(launch.settings, "utf8"));
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain(
      join(stateRoot, "claude", "pending"),
    );
    expect(settings.hooks.PreModelSwitch[0].hooks[0].command).toContain(
      join(stateRoot, "claude", "model-switch"),
    );
    expect(settings.env.HWC_CLAUDE_LIVE_DIR).toBe(join(stateRoot, "claude", "live"));
    expect((await stat(join(stateRoot, "claude", "live"))).mode & 0o777).toBe(0o700);

    const past = new Date(Date.now() - 60_000);
    await utimes(launch.settings, past, past);
    await ensureClaudeSettings(stateRoot);
    expect((await stat(launch.settings)).mtimeMs).toBe(past.getTime());
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
});

test("the settings file is private to the owner, including one created with looser permissions", async () => {
  const stateRoot = await mkdtemp(join(tmpdir(), "hwc-claude-settings-"));
  try {
    const { settings: path } = await ensureClaudeSettings(stateRoot);
    expect((await stat(path)).mode & 0o777).toBe(0o600);

    // 内容が同じなら書き直されないが、モードだけは直る。
    await chmod(path, 0o644);
    await ensureClaudeSettings(stateRoot);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
});

const BASE = {
  runtime: "/opt/bun/bin/bun",
  script: "/srv/hwc/src/server/claude-hook.ts",
  root: "/var/state/pending",
  switches: "/var/state/switch",
  live: "/var/state/live",
};

test("the settings pre-allow the hwc MCP only when it is switched on", () => {
  expect(JSON.parse(claudeSettingsJson({ ...BASE, mcp: true })).permissions).toEqual({
    allow: ["mcp__hwc"],
  });
  // 無効のときは、許可のキーごと付けない。
  expect(JSON.parse(claudeSettingsJson(BASE))).not.toHaveProperty("permissions");
  expect(JSON.parse(claudeSettingsJson({ ...BASE, mcp: false }))).not.toHaveProperty("permissions");
});

test("the MCP config points Claude at the entrance and names the pane in a header it expands itself", () => {
  const config = JSON.parse(claudeMcpConfigJson("http://127.0.0.1:30000/mcp"));

  expect(config).toEqual({
    mcpServers: {
      hwc: {
        type: "http",
        url: "http://127.0.0.1:30000/mcp",
        headers: { "X-Hwc-Pane": "${HERDR_PANE_ID}" },
      },
    },
  });
});

test.each([
  ["0.0.0.0", 30000, "http://127.0.0.1:30000/mcp"],
  ["::", 30000, "http://[::1]:30000/mcp"],
  ["127.0.0.1", 31000, "http://127.0.0.1:31000/mcp"],
  ["192.0.2.10", 30001, "http://192.0.2.10:30001/mcp"],
  ["2001:db8::1", 30000, "http://[2001:db8::1]:30000/mcp"],
])("the entrance URL for %s:%d is %s", (hostname, port, url) => {
  expect(mcpEntranceUrl(hostname, port)).toBe(url);
});

test("the launch carries the MCP config only while the MCP is on, and the file follows the switch", async () => {
  const stateRoot = await mkdtemp(join(tmpdir(), "hwc-claude-settings-"));
  try {
    const off = await ensureClaudeSettings(stateRoot);
    expect(off.mcpConfig).toBeNull();
    expect(JSON.parse(await readFile(off.settings, "utf8"))).not.toHaveProperty("permissions");

    const on = await ensureClaudeSettings(stateRoot, { url: "http://127.0.0.1:30000/mcp" });
    expect(JSON.parse(on.mcpConfig ?? "null").mcpServers.hwc.url).toBe(
      "http://127.0.0.1:30000/mcp",
    );
    expect(JSON.parse(await readFile(on.settings, "utf8")).permissions).toEqual({
      allow: ["mcp__hwc"],
    });

    // スイッチを切ると、同じファイルから許可も消える。
    await ensureClaudeSettings(stateRoot);
    expect(JSON.parse(await readFile(off.settings, "utf8"))).not.toHaveProperty("permissions");
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
});

const endpoint = {
  endpointId: "abc",
  url: "https://api.example.com",
  model: "deepseek-v4.1-flash",
  effort: "high" as string | null,
  keyScript: "/srv/hwc/src/server/endpoint-key.ts",
  stateRoot: "/var/state/hwc",
  sessions: "/var/state/hwc/claude/endpoint-sessions",
  settingsPath: "/var/state/hwc/claude/endpoint-settings/0123.json",
};

function endpointSettings(overrides: Partial<typeof endpoint> = {}) {
  return JSON.parse(
    claudeSettingsJson({
      runtime: "/opt/bun/bin/bun",
      script: "/srv/hwc/src/server/claude-hook.ts",
      root: "/var/state/hwc/claude/pending",
      switches: "/var/state/hwc/claude/model-switch",
      live: "/var/state/hwc/claude/live",
      endpoint: { ...endpoint, ...overrides },
    }),
  );
}

test("an endpoint launch points Claude at the endpoint and reads the key from the helper", () => {
  const settings = endpointSettings();

  expect(settings.env.ANTHROPIC_BASE_URL).toBe("https://api.example.com");
  expect(settings.apiKeyHelper).toBe(
    "cd '/var/state/hwc' && '/opt/bun/bin/bun' '/srv/hwc/src/server/endpoint-key.ts' '/var/state/hwc' 'abc' 'https://api.example.com'",
  );
});

test("credentials and routing left in the shell are blanked for an endpoint launch", () => {
  const { env } = endpointSettings();

  for (const name of [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_EXTRA_BODY",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
  ]) {
    expect(env[name]).toBe("");
  }
});

test("every model slot of an endpoint launch is the chosen model", () => {
  const { env } = endpointSettings();

  for (const name of [
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_FABLE_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "ANTHROPIC_SMALL_FAST_MODEL",
    "CLAUDE_CODE_SUBAGENT_MODEL",
    "CLAUDE_CODE_AUTO_MODE_MODEL",
  ]) {
    expect(env[name]).toBe("deepseek-v4.1-flash");
  }
  expect(env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE).toBe("1");
});

test("the chosen effort is pinned, and a model without efforts sends none", () => {
  expect(endpointSettings().env.CLAUDE_CODE_EFFORT_LEVEL).toBe("high");
  expect(endpointSettings().env.CLAUDE_CODE_SUBAGENT_EFFORT).toBe("high");
  expect(endpointSettings({ effort: null }).env.CLAUDE_CODE_EFFORT_LEVEL).toBe("unset");
  expect(endpointSettings({ effort: null }).env.CLAUDE_CODE_SUBAGENT_EFFORT).toBe("");
});

test("only endpoint launches record their sessions and how to resume them", () => {
  const settings = endpointSettings();

  expect(settings.hooks.SessionStart[0].hooks[0].command).toEndWith(
    "'/var/state/hwc/claude/endpoint-sessions' '/var/state/hwc/claude/endpoint-settings/0123.json' 'deepseek-v4.1-flash'",
  );
});

test("each endpoint selection gets its own settings file and leaves the shared one alone", async () => {
  const stateRoot = await mkdtemp(join(tmpdir(), "hwc-claude-endpoint-"));
  try {
    const shared = await ensureClaudeSettings(stateRoot);
    const before = await readFile(shared.settings, "utf8");
    const { endpointId, url, model } = endpoint;

    const high = await ensureClaudeSettings(stateRoot, null, {
      endpointId,
      url,
      model,
      effort: "high",
    });
    const low = await ensureClaudeSettings(stateRoot, null, {
      endpointId,
      url,
      model,
      effort: "low",
    });
    const again = await ensureClaudeSettings(stateRoot, null, {
      endpointId,
      url,
      model,
      effort: "high",
    });

    expect(high.settings).not.toBe(low.settings);
    expect(again.settings).toBe(high.settings);
    // 復元で同じ起動設定を読み直せるように、hook は自分が入っているファイルを指す。
    const written = JSON.parse(await readFile(high.settings, "utf8"));
    expect(written.hooks.SessionStart[0].hooks[0].command).toContain(`'${high.settings}'`);
    expect((await stat(high.settings)).mode & 0o777).toBe(0o600);
    expect(await readFile(shared.settings, "utf8")).toBe(before);
    expect(before).not.toContain("apiKeyHelper");
    expect(before).not.toContain("SessionStart");
  } finally {
    await rm(stateRoot, { recursive: true, force: true });
  }
});
