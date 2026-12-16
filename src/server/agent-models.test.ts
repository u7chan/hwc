import { describe, expect, test } from "bun:test";
import {
  createAgentModelsClient,
  parseAgyModels,
  parseOpencodeModels,
  parsePiModels,
} from "./agent-models";
import { ChatUnavailableError } from "./chat/errors";
import { OpencodeServiceNotRunningError } from "./chat/opencode";
import type { CodexReader } from "./codex";

const model = { provider: "example", id: "beam" };
const namespacedModel = {
  provider: "cloudflare-workers-ai",
  id: "@cf/meta/llama-3.2-3b-instruct",
};
const table = `provider  model  context  max-out  thinking  images
example   beam   200K     32K      yes       no
example   beam   200K     32K      yes       no
other     beam   200K     32K      no        yes
`;
const service = { url: new URL("http://127.0.0.1:4096"), authorization: "Basic fixture" };

function codexReader(options: { provider?: unknown; pages?: unknown[]; config?: unknown } = {}) {
  const calls: {
    method: string;
    params: Record<string, unknown>;
    directory: string | undefined;
  }[] = [];
  const read: CodexReader = async (directory, run) => {
    let page = 0;
    return run(async (method, params) => {
      calls.push({ method, params, directory });
      if (method === "config/read")
        return options.config ?? { config: { model_provider: options.provider } };
      if (method === "model/list")
        return (
          options.pages?.[page++] ?? { data: [{ id: "picker-id", model: "beam", hidden: false }] }
        );
      throw new Error("Model selection must not start a thread or change config");
    });
  };
  return { read, calls };
}

test("Codex candidates use API model slugs and the effective provider, not picker ids", async () => {
  const { read, calls } = codexReader({
    provider: "example",
    pages: [
      {
        data: [
          { id: "picker-one", model: "beam", hidden: false },
          { id: "picker-two", model: "beam", hidden: false },
          { model: "hidden", hidden: true },
          { model: "--help", hidden: false },
        ],
        nextCursor: "more",
      },
      { data: [{ model: "beam-mini", hidden: false }], nextCursor: null },
    ],
  });
  const client = createAgentModelsClient({ codex: read });
  expect(await client.list("codex", "/project")).toEqual([
    model,
    { provider: "example", id: "beam-mini" },
  ]);
  expect(calls.map((call) => call.method)).toEqual(["config/read", "model/list", "model/list"]);
  expect(calls.every((call) => call.directory === "/project")).toBe(true);
  expect(calls[0]?.params).toEqual({ cwd: "/project", includeLayers: false });
  expect(calls[2]?.params.cursor).toBe("more");
});

test("candidate order follows the CLI, not the model key", async () => {
  const { read } = codexReader({
    pages: [
      {
        data: [
          { model: "z-model", hidden: false },
          { model: "a-model", hidden: false },
        ],
        nextCursor: null,
      },
    ],
  });
  expect(
    (await createAgentModelsClient({ codex: read }).list("codex", "/project")).map(
      (candidate) => candidate.id,
    ),
  ).toEqual(["z-model", "a-model"]);
  expect(
    parsePiModels(`provider  model  context  max-out  thinking  images
example   zeta   1        1        yes       no
example   alpha  1        1        yes       no`).map((candidate) => candidate.id),
  ).toEqual(["zeta", "alpha"]);
  expect(
    parseOpencodeModels({
      data: [
        { providerID: "example", id: "zeta", enabled: true },
        { providerID: "example", id: "alpha", enabled: true },
      ],
    }).map((candidate) => candidate.id),
  ).toEqual(["zeta", "alpha"]);
});

test("Codex uses OpenAI when config leaves the provider unset", async () => {
  const { read } = codexReader();
  expect(await createAgentModelsClient({ codex: read }).list("codex", "/project")).toEqual([
    { provider: "openai", id: "beam" },
  ]);
});

test("an empty Codex model catalog stays empty", async () => {
  const { read } = codexReader({ pages: [{ data: [], nextCursor: null }] });
  expect(await createAgentModelsClient({ codex: read }).list("codex", "/project")).toEqual([]);
});

test("Codex starts only the selected model in the new pane's effective directory", async () => {
  const { read, calls } = codexReader({ provider: "example" });
  const client = createAgentModelsClient({ codex: read });
  expect(await client.startArgs("codex", model, "/new-project")).toEqual(["--model", "beam"]);
  expect(calls.every((call) => call.directory === "/new-project")).toBe(true);
  await expect(
    client.startArgs("codex", { ...model, provider: "other" }, "/new-project"),
  ).rejects.toThrow();
  await expect(
    client.startArgs("codex", { ...model, id: "bea" }, "/new-project"),
  ).rejects.toThrow();
});

test.each([{}, { data: null }, { data: [], nextCursor: 42 }])(
  "malformed Codex catalogs are unavailable: %j",
  async (page) => {
    const { read } = codexReader({ pages: [page] });
    await expect(
      createAgentModelsClient({ codex: read }).list("codex", "/project"),
    ).rejects.toThrow();
  },
);

test("Codex rejects a missing config instead of using an unrelated provider", async () => {
  const { read } = codexReader({ config: {} });
  await expect(
    createAgentModelsClient({ codex: read }).list("codex", "/project"),
  ).rejects.toThrow();
});

test("Codex catalog pagination must advance", async () => {
  const page = { data: [], nextCursor: "same" };
  const { read } = codexReader({ pages: [page, page] });
  await expect(
    createAgentModelsClient({ codex: read }).list("codex", "/project"),
  ).rejects.toThrow();
});

test("excessive Codex catalog pagination fails instead of returning a partial selection", async () => {
  const { read } = codexReader({
    pages: Array.from({ length: 11 }, (_, i) => ({ data: [], nextCursor: `page${i}` })),
  });
  await expect(createAgentModelsClient({ codex: read }).list("codex", "/project")).rejects.toThrow(
    "too large",
  );
});

function claudeClient() {
  const forbidden = () => {
    throw new Error("Claude selection must not start another CLI or service");
  };
  return createAgentModelsClient({
    piModels: async () => forbidden(),
    loadService: async () => forbidden(),
    codex: async () => forbidden(),
  });
}

test("Claude candidates are the CLI's model aliases, not versioned catalog rows", async () => {
  expect(await claudeClient().list("claude", "/project")).toEqual([
    { provider: "claude", id: "fable" },
    { provider: "claude", id: "opus" },
    { provider: "claude", id: "sonnet" },
    { provider: "claude", id: "haiku" },
  ]);
});

test("Claude efforts are the CLI's effort levels for a known alias", async () => {
  const client = claudeClient();
  expect(await client.efforts("claude", { provider: "claude", id: "haiku" }, "/project")).toEqual([
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  await expect(
    client.efforts("claude", { provider: "claude", id: "claude-opus-5-5" }, "/project"),
  ).rejects.toThrow();
  await expect(
    client.efforts("claude", { provider: "example", id: "opus" }, "/project"),
  ).rejects.toThrow();
});

test("Claude starts with the selected alias and effort only", async () => {
  const client = claudeClient();
  const opus = { provider: "claude", id: "opus" };
  expect(await client.startArgs("claude", opus, "/project")).toEqual(["--model", "opus"]);
  expect(
    await client.startArgs("claude", { provider: "claude", id: "sonnet" }, "/new-project", "high"),
  ).toEqual(["--model", "sonnet", "--effort", "high"]);
  await expect(
    client.startArgs("claude", { provider: "claude", id: "opus-5" }, "/project"),
  ).rejects.toThrow();
  await expect(client.startArgs("claude", opus, "/project", "turbo")).rejects.toThrow();
});

test("Pi candidates keep the provider identity and collapse duplicate rows", () => {
  expect(parsePiModels(table)).toEqual([model, { provider: "other", id: "beam" }]);
  expect(parsePiModels("No models available. Use /login to sign in.")).toEqual([]);
});

test("Pi candidates preserve namespaced model IDs starting with @", () => {
  expect(parsePiModels(table.replaceAll("beam", namespacedModel.id))).toEqual([
    { provider: "example", id: namespacedModel.id },
    { provider: "other", id: namespacedModel.id },
  ]);
});

test("unrecognized or malformed Pi output is unavailable, not a fabricated model", () => {
  expect(() => parsePiModels("Failed to load models")).toThrow();
  expect(() => parsePiModels(`${table}unexpected output`)).toThrow();
  expect(() => parsePiModels(table.replace("example   beam", "example   --help"))).toThrow();
});

test("OpenCode candidates include only enabled models and keep provider identity", () => {
  expect(
    parseOpencodeModels({
      data: [
        { providerID: "example", id: "beam", enabled: true },
        { providerID: "example", id: "hidden", enabled: false },
        { providerID: "example", id: "unknown" },
        { providerID: "other", id: "beam", enabled: true },
        { providerID: "other", id: "beam", enabled: true },
        { providerID: "example", id: "--help", enabled: true },
        null,
      ],
    }),
  ).toEqual([model, { provider: "other", id: "beam" }]);
  expect(parseOpencodeModels({ data: [] })).toEqual([]);
  expect(() => parseOpencodeModels({})).toThrow();
});

test("OpenCode marks a model with no price as free, whatever its name", () => {
  expect(
    parseOpencodeModels({
      data: [
        { providerID: "example", id: "beam-free", enabled: true, cost: [{ input: 0, output: 0 }] },
        { providerID: "example", id: "paid", enabled: true, cost: [{ input: 0.12, output: 0.48 }] },
        { providerID: "example", id: "unpriced", enabled: true },
        { providerID: "example", id: "no-tiers", enabled: true, cost: [] },
        { providerID: "example", id: "mixed", enabled: true, cost: [{ input: 0, output: 2 }] },
        {
          providerID: "example",
          id: "cache-read-paid",
          enabled: true,
          cost: [{ input: 0, output: 0, cache: { read: 0.1, write: 0 } }],
        },
        {
          providerID: "example",
          id: "cache-write-paid",
          enabled: true,
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 2 } }],
        },
        {
          providerID: "example",
          id: "cache-free",
          enabled: true,
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        },
      ],
    }),
  ).toEqual([
    { provider: "example", id: "beam-free", free: true },
    { provider: "example", id: "paid" },
    { provider: "example", id: "unpriced" },
    { provider: "example", id: "no-tiers" },
    { provider: "example", id: "mixed" },
    { provider: "example", id: "cache-read-paid" },
    { provider: "example", id: "cache-write-paid" },
    { provider: "example", id: "cache-free", free: true },
  ]);
});

test("enabled Cloudflare Workers AI models stay in the OpenCode candidates", () => {
  expect(
    parseOpencodeModels({
      data: [
        {
          providerID: namespacedModel.provider,
          id: namespacedModel.id,
          enabled: true,
        },
      ],
    }),
  ).toEqual([namespacedModel]);
});

test("Pi startup uses the new pane's directory and a provider-qualified --model", async () => {
  const directories: string[] = [];
  const client = createAgentModelsClient({
    piModels: async (directory) => {
      directories.push(directory);
      return table;
    },
    loadService: async () => {
      throw new Error("Pi must not contact OpenCode");
    },
  });
  expect(await client.startArgs("pi", model, "/new-project")).toEqual(["--model", "example/beam"]);
  expect(directories).toEqual(["/new-project"]);
});

test("an unavailable Pi model is rejected instead of relying on CLI fuzzy matching", async () => {
  const client = createAgentModelsClient({ piModels: async () => table });
  await expect(client.startArgs("pi", { ...model, id: "bea" }, "/project")).rejects.toThrow();
});

test("the allowlist filters the candidates but keeps the raw catalog for the settings screen", async () => {
  const client = createAgentModelsClient({
    piModels: async () => table,
    allowlist: () => ({ pi: ["example/beam"] }),
  });

  expect(await client.catalog!("pi", "/project")).toEqual([
    model,
    { provider: "other", id: "beam" },
  ]);
  expect(await client.list("pi", "/project")).toEqual([model]);
  // 項目の無いエージェントは絞らない。
  expect(await client.list("claude", "/project")).toEqual(
    await client.catalog!("claude", "/project"),
  );
});

test("a model taken off the list is not started even when the CLI still returns it", async () => {
  const client = createAgentModelsClient({
    piModels: async () => table,
    allowlist: () => ({ pi: ["example/beam"] }),
  });

  await expect(
    client.startArgs("pi", { provider: "other", id: "beam" }, "/project"),
  ).rejects.toThrow("not available");
});

test("an empty allowlist object leaves the candidates untouched", async () => {
  const client = createAgentModelsClient({
    piModels: async () => table,
    allowlist: () => ({}),
  });
  expect(await client.list("pi", "/project")).toEqual(await client.catalog!("pi", "/project"));
});

test.each([model, namespacedModel])(
  "OpenCode starts %j on a new session without changing shared config",
  async (selected) => {
    const calls: { path: string; body: unknown }[] = [];
    const client = createAgentModelsClient({
      loadService: async () => service,
      request: async (_service, path, _timeout, body) => {
        calls.push({ path, body });
        return path.startsWith("/api/model")
          ? { data: [{ providerID: selected.provider, id: selected.id, enabled: true }] }
          : { data: { id: "ses_fixture" } };
      },
    });
    expect(await client.startArgs("opencode", selected, "/new-project")).toEqual([
      "--session",
      "ses_fixture",
    ]);
    expect(calls).toEqual([
      { path: "/api/model?location%5Bdirectory%5D=%2Fnew-project", body: undefined },
      {
        path: "/api/session",
        body: {
          model: { providerID: selected.provider, id: selected.id },
          location: { directory: "/new-project" },
        },
      },
    ]);
  },
);

function stoppedOpencode(options: { start?: () => Promise<void> } = {}) {
  let running = false;
  let starts = 0;
  const client = createAgentModelsClient({
    loadService: async () => {
      if (!running) throw new OpencodeServiceNotRunningError();
      return service;
    },
    request: async (_service, path) =>
      path === "/api/session"
        ? { data: { id: "ses_fixture" } }
        : {
            data: [{ providerID: "example", id: "beam", enabled: true, variants: [{ id: "eco" }] }],
          },
    startService: async () => {
      starts += 1;
      await options.start?.();
      running = true;
    },
  });
  return { client, starts: () => starts };
}

describe("a stopped OpenCode service is started when candidates are read", () => {
  test("models are read after starting the service", async () => {
    const { client, starts } = stoppedOpencode();
    expect(await client.list("opencode", "/project")).toEqual([model]);
    expect(starts()).toBe(1);
  });

  test("efforts and the launch also start the service", async () => {
    const effortsRead = stoppedOpencode();
    expect(await effortsRead.client.efforts("opencode", model, "/project")).toEqual(["eco"]);
    expect(effortsRead.starts()).toBe(1);
    const launch = stoppedOpencode();
    expect(await launch.client.startArgs("opencode", model, "/project")).toEqual([
      "--session",
      "ses_fixture",
    ]);
    expect(launch.starts()).toBe(1);
  });

  test("concurrent reads share one start", async () => {
    const { client, starts } = stoppedOpencode();
    await Promise.all([client.list("opencode", "/a"), client.list("opencode", "/b")]);
    expect(starts()).toBe(1);
  });

  test("a failed start still reports the service as not running, and the next read tries again", async () => {
    const { client, starts } = stoppedOpencode({
      start: async () => {
        throw new Error("opencode is not installed");
      },
    });
    await expect(client.list("opencode", "/project")).rejects.toBeInstanceOf(
      OpencodeServiceNotRunningError,
    );
    await expect(client.list("opencode", "/project")).rejects.toBeInstanceOf(
      OpencodeServiceNotRunningError,
    );
    expect(starts()).toBe(2);
  });

  test("other service failures do not start the service", async () => {
    let starts = 0;
    const client = createAgentModelsClient({
      loadService: async () => {
        throw new ChatUnavailableError("opencode service is not on loopback");
      },
      startService: async () => {
        starts += 1;
      },
    });
    await expect(client.list("opencode", "/project")).rejects.toThrow("loopback");
    expect(starts).toBe(0);
  });
});

const ENTRY_PATH = "/api/experimental/session/ses_fixture/instructions/entries/hwc-herdr";

function noteOpencode(options: { entry?: () => unknown } = {}) {
  const calls: { path: string; body: unknown; method: unknown }[] = [];
  const client = createAgentModelsClient({
    loadService: async () => service,
    opencodeInstructions: "note",
    request: async (_service, path, _timeout, body, method) => {
      calls.push({ path, body, method });
      if (path.startsWith("/api/model"))
        return { data: [{ providerID: model.provider, id: model.id, enabled: true }] };
      if (path === "/api/session") return { data: { id: "ses_fixture" } };
      return options.entry?.() ?? null;
    },
  });
  return { client, calls };
}

test("OpenCode puts the note on the new session as an instruction entry", async () => {
  const { client, calls } = noteOpencode();
  expect(await client.startArgs("opencode", model, "/project")).toEqual([
    "--session",
    "ses_fixture",
  ]);
  expect(calls.at(-1)).toEqual({ path: ENTRY_PATH, body: { value: "note" }, method: "PUT" });
});

test("OpenCode starts the session even when the note cannot be added", async () => {
  const { client } = noteOpencode({
    entry: () => {
      throw new ChatUnavailableError("opencode service answered 404");
    },
  });
  expect(await client.startArgs("opencode", model, "/project")).toEqual([
    "--session",
    "ses_fixture",
  ]);
});

test("an OpenCode launch without a model opens a session without one and adds the note", async () => {
  const { client, calls } = noteOpencode();
  expect(await client.openCodeSession?.("/project")).toEqual(["--session", "ses_fixture"]);
  expect(calls).toEqual([
    { path: "/api/session", body: { location: { directory: "/project" } }, method: undefined },
    { path: ENTRY_PATH, body: { value: "note" }, method: "PUT" },
  ]);
});

test("an OpenCode launch without a model asks for no arguments when no session is created", async () => {
  const client = createAgentModelsClient({
    loadService: async () => service,
    opencodeInstructions: "note",
    request: async () => {
      throw new ChatUnavailableError("opencode service answered 500");
    },
  });
  expect(await client.openCodeSession?.("/project")).toEqual([]);
});

test("role instructions replace the default note in the same entry, with or without a model", async () => {
  const withModel = noteOpencode();
  const without = noteOpencode();

  await withModel.client.startArgs("opencode", model, "/project", null, "role and note");
  await without.client.openCodeSession?.("/project", "role and note");

  expect(withModel.calls.at(-1)).toEqual({
    path: ENTRY_PATH,
    body: { value: "role and note" },
    method: "PUT",
  });
  expect(without.calls.at(-1)).toEqual({
    path: ENTRY_PATH,
    body: { value: "role and note" },
    method: "PUT",
  });
});

test("role instructions that cannot be set fail the launch instead of starting without them", async () => {
  const entry = () => {
    throw new ChatUnavailableError("opencode service answered 404");
  };

  await expect(
    noteOpencode({ entry }).client.startArgs("opencode", model, "/project", null, "role"),
  ).rejects.toThrow("404");
  await expect(
    noteOpencode({ entry }).client.openCodeSession?.("/project", "role"),
  ).rejects.toThrow("404");
});

test("role instructions fail a launch without a model when the session cannot be created", async () => {
  const client = createAgentModelsClient({
    loadService: async () => service,
    request: async () => {
      throw new ChatUnavailableError("opencode service answered 500");
    },
  });

  await expect(client.openCodeSession?.("/project", "role")).rejects.toThrow("500");
});

test("an unavailable OpenCode model does not create a session", async () => {
  const paths: string[] = [];
  const client = createAgentModelsClient({
    loadService: async () => service,
    request: async (_service, path) => {
      paths.push(path);
      return { data: [] };
    },
  });
  await expect(client.startArgs("opencode", model, "/project")).rejects.toThrow();
  expect(paths).toHaveLength(1);
  expect(paths[0]).toStartWith("/api/model?");
});

test.each([{}, { data: {} }, { data: { id: "--help" } }])(
  "a malformed new session response is rejected: %j",
  async (reply) => {
    const client = createAgentModelsClient({
      loadService: async () => service,
      request: async (_service, path) =>
        path.startsWith("/api/model")
          ? { data: [{ providerID: "example", id: "beam", enabled: true }] }
          : reply,
    });
    await expect(client.startArgs("opencode", model, "/project")).rejects.toThrow();
  },
);

test("the OpenCode transport reads models and posts the selected model to session.create", async () => {
  const calls: { method: string; path: string; authorization: string | null; body: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      calls.push({
        method: request.method,
        path,
        authorization: request.headers.get("authorization"),
        body: request.method === "POST" ? await request.json() : null,
      });
      return Response.json(
        path === "/api/model"
          ? { data: [{ providerID: "example", id: "beam", enabled: true }] }
          : { data: { id: "ses_fixture" } },
      );
    },
  });
  try {
    const client = createAgentModelsClient({
      loadService: async () => ({ ...service, url: server.url }),
    });
    expect(await client.startArgs("opencode", model, "/project")).toEqual([
      "--session",
      "ses_fixture",
    ]);
    expect(calls).toEqual([
      { method: "GET", path: "/api/model", authorization: service.authorization, body: null },
      {
        method: "POST",
        path: "/api/session",
        authorization: service.authorization,
        body: { model: { providerID: "example", id: "beam" }, location: { directory: "/project" } },
      },
    ]);
  } finally {
    server.stop(true);
  }
});

test("Pi effort discovery uses the selected provider/model and directory, not a common scale", async () => {
  const seen: unknown[] = [];
  const client = createAgentModelsClient({
    piModels: async () => table,
    piEfforts: async (...args) => {
      seen.push(args);
      return ["minimal", "high", "max"];
    },
  });
  expect(await client.efforts("pi", model, "/project")).toEqual(["minimal", "high", "max"]);
  expect(await client.startArgs("pi", model, "/new-project", "max")).toEqual([
    "--model",
    "example/beam",
    "--thinking",
    "max",
  ]);
  expect(seen).toEqual([
    ["/project", model],
    ["/new-project", model],
  ]);
  await expect(client.startArgs("pi", model, "/new-project", "low")).rejects.toThrow("effort");
});

test("default Pi effort does not fetch capabilities or pass a thinking override", async () => {
  const client = createAgentModelsClient({
    piModels: async () => table,
    piEfforts: async () => {
      throw new Error("must not read efforts");
    },
  });
  expect(await client.startArgs("pi", model, "/project", null)).toEqual([
    "--model",
    "example/beam",
  ]);
});

test("Pi off is an explicit supported value, not an alias for the CLI default", async () => {
  const client = createAgentModelsClient({
    piModels: async () => table,
    piEfforts: async () => ["off", "high"],
  });
  expect(await client.startArgs("pi", model, "/project", "off")).toEqual([
    "--model",
    "example/beam",
    "--thinking",
    "off",
  ]);
});

test("Codex exposes only the selected model's returned effort values and passes a one-shot config override", async () => {
  const { read } = codexReader({
    provider: "example",
    pages: [
      {
        data: [
          {
            model: "beam",
            supportedReasoningEfforts: [{ reasoningEffort: "none" }, { reasoningEffort: "xhigh" }],
          },
          { model: "other", supportedReasoningEfforts: [{ reasoningEffort: "low" }] },
        ],
      },
    ],
  });
  const client = createAgentModelsClient({ codex: read });
  expect(await client.efforts("codex", model, "/project")).toEqual(["none", "xhigh"]);
  expect(await client.startArgs("codex", model, "/project", "xhigh")).toEqual([
    "--model",
    "beam",
    "--config",
    'model_reasoning_effort="xhigh"',
  ]);
  expect(await client.startArgs("codex", model, "/project", "none")).toEqual([
    "--model",
    "beam",
    "--config",
    'model_reasoning_effort="none"',
  ]);
  await expect(client.startArgs("codex", model, "/project", "low")).rejects.toThrow("effort");
  await expect(
    client.efforts("codex", { ...model, provider: "other" }, "/project"),
  ).rejects.toThrow();
});

test.each(
  [undefined, null, [{ reasoningEffort: "" }], [{ reasoningEffort: 1 }]].map(
    (supportedReasoningEfforts) => ({ supportedReasoningEfforts }),
  ),
)(
  "missing or malformed Codex effort metadata is unavailable: %j",
  async ({ supportedReasoningEfforts }) => {
    const { read } = codexReader({
      provider: "example",
      pages: [{ data: [{ model: "beam", supportedReasoningEfforts }] }],
    });
    await expect(
      createAgentModelsClient({ codex: read }).efforts("codex", model, "/project"),
    ).rejects.toThrow();
  },
);

test("an explicit Codex effort is never silently replaced when the catalog changes", async () => {
  let values = ["high"];
  const read: CodexReader = async (_directory, run) =>
    run(async (method) =>
      method === "config/read"
        ? { config: { model_provider: "example" } }
        : {
            data: [
              {
                model: "beam",
                supportedReasoningEfforts: values.map((reasoningEffort) => ({ reasoningEffort })),
              },
            ],
          },
    );
  const client = createAgentModelsClient({ codex: read });
  expect(await client.efforts("codex", model, "/project")).toEqual(["high"]);
  values = ["low"];
  await client.efforts("codex", model, "/project", { refresh: true });
  await expect(client.startArgs("codex", model, "/project", "high")).rejects.toThrow("effort");
});

test("OpenCode keeps custom variant names and applies one only to the new session", async () => {
  const bodies: unknown[] = [];
  const client = createAgentModelsClient({
    loadService: async () => service,
    request: async (_service, path, _timeout, body) => {
      if (path.startsWith("/api/model"))
        return {
          data: [
            {
              providerID: "example",
              id: "beam",
              enabled: true,
              variants: [{ id: "eco" }, { id: "じっくり review" }],
            },
            { providerID: "other", id: "beam", enabled: true, variants: [{ id: "high" }] },
          ],
        };
      bodies.push(body);
      return { data: { id: "ses_fixture" } };
    },
  });
  expect(await client.efforts("opencode", model, "/project")).toEqual(["eco", "じっくり review"]);
  expect(await client.startArgs("opencode", model, "/project", "じっくり review")).toEqual([
    "--session",
    "ses_fixture",
  ]);
  expect(bodies).toEqual([
    {
      model: { providerID: "example", id: "beam", variant: "じっくり review" },
      location: { directory: "/project" },
    },
  ]);
  await expect(client.startArgs("opencode", model, "/project", "high")).rejects.toThrow("effort");
  expect(bodies).toHaveLength(1);
});

test.each(
  [undefined, null, [{ id: "" }], [{ id: "high\nexit" }], [{ id: 1 }]].map((variants) => ({
    variants,
  })),
)("missing or malformed OpenCode variants are unavailable: %j", async ({ variants }) => {
  const client = createAgentModelsClient({
    loadService: async () => service,
    request: async () => ({
      data: [{ providerID: "example", id: "beam", enabled: true, variants }],
    }),
  });
  await expect(client.efforts("opencode", model, "/project")).rejects.toThrow();
});

test.each(["codex", "opencode"] as const)(
  "%s distinguishes unsupported effort from unavailable metadata",
  async (agent) => {
    const { read } = codexReader({
      provider: "example",
      pages: [{ data: [{ model: "beam", supportedReasoningEfforts: [] }] }],
    });
    const client = createAgentModelsClient({
      codex: read,
      loadService: async () => service,
      request: async () => ({
        data: [{ providerID: "example", id: "beam", enabled: true, variants: [] }],
      }),
    });
    expect(await client.efforts(agent, model, "/project")).toEqual([]);
    await expect(client.startArgs(agent, model, "/project", "high")).rejects.toThrow("effort");
  },
);

const agyOutput = `gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-medium\tGemini 4 Neon (Medium)
gemini-4-neon-low\tGemini 4 Neon (Low)
claude-opus-5-5-low\tClaude Opus 5.5 (Low)
gemini-pro-orchestrator\tOrchestrator (Carbon)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-4-neon-high\tGemini 4 Neon (High)
`;

describe("Antigravity", () => {
  test("rows of one model become one candidate whose efforts run from weakest to strongest whatever order the CLI listed them in, with one fixed provider", () => {
    expect(parseAgyModels(agyOutput)).toEqual([
      {
        model: { provider: "agy", id: "gemini-4-neon" },
        efforts: ["low", "medium", "high", "xhigh"],
      },
      { model: { provider: "agy", id: "claude-opus-5-5" }, efforts: ["low"] },
      { model: { provider: "agy", id: "gemini-pro-orchestrator" }, efforts: [] },
      { model: { provider: "agy", id: "gemini-pro-orchestrator-neon" }, efforts: [] },
    ]);
  });

  test("an empty or malformed list is unavailable, not a fabricated model", () => {
    expect(() => parseAgyModels("")).toThrow();
    expect(() => parseAgyModels("Fetching available models...\n")).toThrow();
    expect(() => parseAgyModels("gemini-4-neon-high\tA\tB\n")).toThrow();
    expect(() => parseAgyModels("not a model id\tLabel\n")).toThrow();
  });

  test("the picker lists models and efforts separately, and a model without efforts has none", async () => {
    const client = createAgentModelsClient({ agyModels: async () => agyOutput });
    const neon = { provider: "agy", id: "gemini-4-neon" };

    expect((await client.list("agy", "/work/app")).map((model) => model.id)).toEqual([
      "gemini-4-neon",
      "claude-opus-5-5",
      "gemini-pro-orchestrator",
      "gemini-pro-orchestrator-neon",
    ]);
    expect(await client.efforts("agy", neon, "/work/app")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(
      await client.efforts("agy", { provider: "agy", id: "gemini-pro-orchestrator" }, "/work/app"),
    ).toEqual([]);
  });

  test("startup passes the id the CLI listed, rebuilt from the model and effort, and reads candidates in the new pane's directory", async () => {
    const directories: string[] = [];
    const client = createAgentModelsClient({
      agyModels: async (directory) => {
        directories.push(directory);
        return agyOutput;
      },
    });

    expect(
      await client.startArgs("agy", { provider: "agy", id: "gemini-4-neon" }, "/work/app", "xhigh"),
    ).toEqual(["--model", "gemini-4-neon-xhigh"]);
    expect(directories).toEqual(["/work/app"]);
  });

  test("a model without efforts starts with its id as it is", async () => {
    const client = createAgentModelsClient({ agyModels: async () => agyOutput });

    expect(
      await client.startArgs(
        "agy",
        { provider: "agy", id: "gemini-pro-orchestrator-neon" },
        "/work/app",
      ),
    ).toEqual(["--model", "gemini-pro-orchestrator-neon"]);
  });

  test("the CLI is asked once per startup, not once for the model and again for the effort", async () => {
    let calls = 0;
    const client = createAgentModelsClient({
      agyModels: async () => {
        calls += 1;
        return agyOutput;
      },
    });

    await client.startArgs("agy", { provider: "agy", id: "gemini-4-neon" }, "/work/app", "low");
    expect(calls).toBe(1);
  });

  test("a model the CLI does not list is rejected instead of being passed through", async () => {
    const client = createAgentModelsClient({ agyModels: async () => agyOutput });

    await expect(
      client.startArgs("agy", { provider: "agy", id: "gemini-9-unknown" }, "/work/app", "low"),
    ).rejects.toThrow("The selected model is not available");
    await expect(
      client.efforts("agy", { provider: "agy", id: "gemini-9-unknown" }, "/work/app"),
    ).rejects.toThrow("The selected model is not available");
  });

  test("an effort the model does not offer is rejected, so no unlisted id reaches the CLI", async () => {
    const client = createAgentModelsClient({ agyModels: async () => agyOutput });

    await expect(
      client.startArgs("agy", { provider: "agy", id: "claude-opus-5-5" }, "/work/app", "xhigh"),
    ).rejects.toThrow("The selected effort is not available");
    await expect(
      client.startArgs(
        "agy",
        { provider: "agy", id: "gemini-pro-orchestrator" },
        "/work/app",
        "high",
      ),
    ).rejects.toThrow("The selected effort is not available");
  });

  test("a model that has efforts cannot start without one, because its bare id is not a model", async () => {
    const client = createAgentModelsClient({ agyModels: async () => agyOutput });

    await expect(
      client.startArgs("agy", { provider: "agy", id: "gemini-4-neon" }, "/work/app"),
    ).rejects.toThrow("The selected model requires an effort");
  });
});
