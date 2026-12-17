import { describe, expect, test } from "bun:test";
import { createAgentModelsClient } from "./agent-models";
import { OpencodeServiceNotRunningError } from "./chat/opencode";
import type { CodexReader } from "./codex";

const model = { provider: "example", id: "beam" };
const other = { provider: "other", id: "beam" };
const service = { url: new URL("http://127.0.0.1:4096"), authorization: "Basic fixture" };
const table = `provider  model  context  max-out  thinking  images
example   beam   200K     32K      yes       no
other     beam   200K     32K      no        yes
`;
const agyOutput = "gemini-4-neon-low\tNeon low\ngemini-4-neon-high\tNeon high\n";
const neon = { provider: "agy", id: "gemini-4-neon" };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function clock() {
  let at = 0;
  return { now: () => at, advance: (ms: number) => void (at += ms) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("candidates are read once and shared", () => {
  test("repeated reads of the same agent and directory run the CLI once", async () => {
    let calls = 0;
    const client = createAgentModelsClient({
      piModels: async () => {
        calls += 1;
        return table;
      },
    });
    await client.list("pi", "/project");
    await client.list("pi", "/project");
    await client.catalog!("pi", "/project");
    expect(calls).toBe(1);
  });

  test("concurrent reads run the CLI once", async () => {
    let calls = 0;
    const gate = deferred<string>();
    const begun = deferred<void>();
    const client = createAgentModelsClient({
      piModels: async () => {
        calls += 1;
        begun.resolve();
        return gate.promise;
      },
    });
    const reads = Promise.all([
      client.list("pi", "/project"),
      client.list("pi", "/project"),
      client.catalog!("pi", "/project"),
    ]);
    await begun.promise;
    gate.resolve(table);
    const [first, second] = await reads;
    expect(first).toEqual([model, other]);
    expect(second).toEqual(first);
    expect(calls).toBe(1);
  });

  test("each directory has its own candidates, and a different spelling of one directory shares them", async () => {
    const directories: string[] = [];
    const client = createAgentModelsClient({
      piModels: async (directory) => {
        directories.push(directory);
        return table;
      },
    });
    await client.list("pi", "/project-a");
    await client.list("pi", "/project-b");
    await client.list("pi", "/project-a/");
    expect(directories).toEqual(["/project-a", "/project-b"]);
  });

  test("each agent has its own candidates in one directory", async () => {
    let pi = 0;
    let agy = 0;
    const client = createAgentModelsClient({
      piModels: async () => {
        pi += 1;
        return table;
      },
      agyModels: async () => {
        agy += 1;
        return agyOutput;
      },
    });
    await client.list("pi", "/project");
    await client.list("agy", "/project");
    expect([pi, agy]).toEqual([1, 1]);
  });

  test("Pi efforts are cached per model and directory", async () => {
    const seen: string[] = [];
    const client = createAgentModelsClient({
      piEfforts: async (directory, selected) => {
        seen.push(`${directory} ${selected.provider}/${selected.id}`);
        return ["off", "high"];
      },
    });
    expect(await client.efforts("pi", model, "/project")).toEqual(["off", "high"]);
    await client.efforts("pi", model, "/project");
    await client.efforts("pi", other, "/project");
    await client.efforts("pi", model, "/elsewhere");
    expect(seen).toEqual([
      "/project example/beam",
      "/project other/beam",
      "/elsewhere example/beam",
    ]);
  });

  test("Pi efforts do not read the model list", async () => {
    const client = createAgentModelsClient({
      piModels: async () => {
        throw new Error("Pi efforts must not list models");
      },
      piEfforts: async () => ["high"],
    });
    expect(await client.efforts("pi", model, "/project")).toEqual(["high"]);
  });
});

describe("one read gives the list, the efforts and the launch", () => {
  test("Antigravity", async () => {
    let calls = 0;
    const client = createAgentModelsClient({
      agyModels: async () => {
        calls += 1;
        return agyOutput;
      },
    });
    expect((await client.list("agy", "/project")).map(({ id }) => id)).toEqual(["gemini-4-neon"]);
    expect(await client.efforts("agy", neon, "/project")).toEqual(["low", "high"]);
    expect(await client.startArgs("agy", neon, "/project", "high")).toEqual([
      "--model",
      "gemini-4-neon-high",
    ]);
    expect(calls).toBe(1);
  });

  test("Codex", async () => {
    const methods: string[] = [];
    const read: CodexReader = async (_directory, run) =>
      run(async (method) => {
        methods.push(method);
        return method === "config/read"
          ? { config: { model_provider: "example" } }
          : {
              data: [{ model: "beam", supportedReasoningEfforts: [{ reasoningEffort: "high" }] }],
            };
      });
    const client = createAgentModelsClient({ codex: read });
    expect(await client.list("codex", "/project")).toEqual([model]);
    expect(await client.efforts("codex", model, "/project")).toEqual(["high"]);
    await client.startArgs("codex", model, "/project", "high");
    expect(methods).toEqual(["config/read", "model/list"]);
  });

  test("OpenCode reads the model endpoint once, and only creating the session is a separate request", async () => {
    const paths: string[] = [];
    const client = createAgentModelsClient({
      loadService: async () => service,
      request: async (_service, path) => {
        paths.push(path);
        return path === "/api/session"
          ? { data: { id: "ses_fixture" } }
          : {
              data: [
                { providerID: "example", id: "beam", enabled: true, variants: [{ id: "eco" }] },
              ],
            };
      },
    });
    expect(await client.list("opencode", "/project")).toEqual([model]);
    expect(await client.efforts("opencode", model, "/project")).toEqual(["eco"]);
    await client.startArgs("opencode", model, "/project", "eco");
    expect(paths.filter((path) => path.startsWith("/api/model"))).toHaveLength(1);
    expect(paths.filter((path) => path === "/api/session")).toHaveLength(1);
  });
});

describe("the allowlist is applied each time a list is read", () => {
  test("changing it takes effect without reading the CLI again, and the catalog stays unfiltered", async () => {
    let calls = 0;
    let allowed: Record<string, string[]> = { pi: ["example/beam"] };
    const client = createAgentModelsClient({
      piModels: async () => {
        calls += 1;
        return table;
      },
      allowlist: () => allowed,
    });
    expect(await client.list("pi", "/project")).toEqual([model]);
    allowed = { pi: ["other/beam"] };
    expect(await client.list("pi", "/project")).toEqual([other]);
    allowed = {};
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    expect(await client.catalog!("pi", "/project")).toEqual([model, other]);
    expect(calls).toBe(1);
  });

  test("a launch follows the allowlist as it is now", async () => {
    let allowed: Record<string, string[]> = {};
    const client = createAgentModelsClient({
      piModels: async () => table,
      allowlist: () => allowed,
    });
    expect(await client.startArgs("pi", other, "/project")).toEqual(["--model", "other/beam"]);
    allowed = { pi: ["example/beam"] };
    await expect(client.startArgs("pi", other, "/project")).rejects.toThrow("not available");
  });
});

describe("a value past its TTL is returned at once and read again behind", () => {
  test("the stale list is returned, and the next read sees the new one", async () => {
    const time = clock();
    let output = table;
    let calls = 0;
    const client = createAgentModelsClient({
      ttlMs: 1_000,
      now: time.now,
      piModels: async () => {
        calls += 1;
        return output;
      },
    });
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    output = table.replace(/other .*\n/, "");
    time.advance(999);
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    expect(calls).toBe(1);
    time.advance(1);
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    await flush();
    expect(calls).toBe(2);
    expect(await client.list("pi", "/project")).toEqual([model]);
    expect(calls).toBe(2);
  });

  test("a failed read behind keeps the old value and does not raise", async () => {
    const time = clock();
    let fail = false;
    let calls = 0;
    const client = createAgentModelsClient({
      ttlMs: 1_000,
      now: time.now,
      piModels: async () => {
        calls += 1;
        if (fail) throw new Error("Pi model list failed");
        return table;
      },
    });
    await client.list("pi", "/project");
    fail = true;
    time.advance(1_000);
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    await flush();
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  test("reads while the read behind is running do not start another", async () => {
    const time = clock();
    const gate = deferred<string>();
    let calls = 0;
    const client = createAgentModelsClient({
      ttlMs: 1_000,
      now: time.now,
      piModels: async () => {
        calls += 1;
        return calls === 1 ? table : gate.promise;
      },
    });
    await client.list("pi", "/project");
    time.advance(1_000);
    await client.list("pi", "/project");
    await client.list("pi", "/project");
    expect(calls).toBe(2);
    gate.resolve(table);
  });
});

describe("a failure is not kept", () => {
  test("the next read runs the CLI again", async () => {
    let calls = 0;
    const client = createAgentModelsClient({
      piModels: async () => {
        calls += 1;
        if (calls === 1) throw new Error("Pi model list failed");
        return table;
      },
    });
    await expect(client.list("pi", "/project")).rejects.toThrow("failed");
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    expect(calls).toBe(2);
  });

  test("a stopped OpenCode service is still reported as not running, and nothing is kept", async () => {
    let running = false;
    let reads = 0;
    const client = createAgentModelsClient({
      loadService: async () => {
        if (!running) throw new OpencodeServiceNotRunningError();
        return service;
      },
      request: async () => {
        reads += 1;
        return { data: [{ providerID: "example", id: "beam", enabled: true }] };
      },
      startService: async () => {},
    });
    await expect(client.list("opencode", "/project")).rejects.toBeInstanceOf(
      OpencodeServiceNotRunningError,
    );
    await expect(client.efforts("opencode", model, "/project")).rejects.toBeInstanceOf(
      OpencodeServiceNotRunningError,
    );
    running = true;
    expect(await client.list("opencode", "/project")).toEqual([model]);
    expect(reads).toBe(1);
  });
});

describe("a refresh ignores what is kept", () => {
  test("the list is read again and replaces the kept one", async () => {
    let output = table;
    let calls = 0;
    const client = createAgentModelsClient({
      piModels: async () => {
        calls += 1;
        return output;
      },
    });
    await client.list("pi", "/project");
    output = table.replace(/other .*\n/, "");
    expect(await client.list("pi", "/project", { refresh: true })).toEqual([model]);
    expect(await client.list("pi", "/project")).toEqual([model]);
    expect(await client.catalog!("pi", "/project", { refresh: true })).toEqual([model]);
    expect(calls).toBe(3);
  });

  test("efforts are read again, from the CLI output for Antigravity and per model for Pi", async () => {
    let agy = agyOutput;
    let pi = ["high"];
    const client = createAgentModelsClient({
      agyModels: async () => agy,
      piEfforts: async () => pi,
    });
    expect(await client.efforts("agy", neon, "/project")).toEqual(["low", "high"]);
    expect(await client.efforts("pi", model, "/project")).toEqual(["high"]);
    agy = "gemini-4-neon-low\tNeon low\n";
    pi = ["off"];
    expect(await client.efforts("agy", neon, "/project", { refresh: true })).toEqual(["low"]);
    expect(await client.efforts("pi", model, "/project", { refresh: true })).toEqual(["off"]);
  });

  test("a failed refresh raises and keeps the value that was there", async () => {
    let fail = false;
    const client = createAgentModelsClient({
      piModels: async () => {
        if (fail) throw new Error("Pi model list failed");
        return table;
      },
    });
    await client.list("pi", "/project");
    fail = true;
    await expect(client.list("pi", "/project", { refresh: true })).rejects.toThrow("failed");
    expect(await client.list("pi", "/project")).toEqual([model, other]);
  });
});

describe("prewarm", () => {
  test("reads the candidates of installed agents once per directory, so the first read waits for nothing", async () => {
    const piDirectories: string[] = [];
    let agy = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: true, agy: false, claude: true, codex: false, opencode: false }),
      piModels: async (directory) => {
        piDirectories.push(directory);
        return table;
      },
      agyModels: async () => {
        agy += 1;
        return agyOutput;
      },
    });
    await client.prewarm!(["/home/fixture", "/work/app", "/work/app/"]);
    expect([...piDirectories].sort()).toEqual(["/home/fixture", "/work/app"]);
    expect(agy).toBe(0);
    await client.list("pi", "/work/app");
    expect(piDirectories).toHaveLength(2);
  });

  test("a failure is dropped and left for the read that needs it", async () => {
    let calls = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: true, agy: false, claude: false, codex: false, opencode: false }),
      piModels: async () => {
        calls += 1;
        if (calls === 1) throw new Error("Pi model list failed");
        return table;
      },
    });
    await client.prewarm!(["/project"]);
    expect(await client.list("pi", "/project")).toEqual([model, other]);
    expect(calls).toBe(2);
  });

  test("does not start a stopped OpenCode service", async () => {
    let starts = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: false, agy: false, claude: false, codex: false, opencode: true }),
      loadService: async () => {
        throw new OpencodeServiceNotRunningError();
      },
      startService: async () => {
        starts += 1;
      },
    });
    await client.prewarm!(["/project"]);
    expect(starts).toBe(0);
    await expect(client.list("opencode", "/project")).rejects.toBeInstanceOf(
      OpencodeServiceNotRunningError,
    );
    expect(starts).toBe(1);
  });

  test("a read that comes while it runs still starts the stopped service", async () => {
    let running = false;
    let starts = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: false, agy: false, claude: false, codex: false, opencode: true }),
      loadService: async () => {
        if (!running) throw new OpencodeServiceNotRunningError();
        return service;
      },
      request: async () => ({ data: [{ providerID: "example", id: "beam", enabled: true }] }),
      startService: async () => {
        starts += 1;
        running = true;
      },
    });
    const [, listed] = await Promise.all([
      client.prewarm!(["/project"]),
      client.list("opencode", "/project"),
    ]);
    expect(listed).toEqual([model]);
    expect(starts).toBe(1);
  });

  // service.json は残っているが、サービスは止まっている（接続が拒まれる）状態。
  function staleServiceFile() {
    let running = false;
    let starts = 0;
    let reads = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: false, agy: false, claude: false, codex: false, opencode: true }),
      loadService: async () => service,
      request: async () => {
        if (!running) throw new OpencodeServiceNotRunningError();
        reads += 1;
        return { data: [{ providerID: "example", id: "beam", enabled: true }] };
      },
      startService: async () => {
        starts += 1;
        running = true;
      },
    });
    return { client, starts: () => starts, reads: () => reads };
  }

  test("does not start the service even when its file is left behind by a stopped one", async () => {
    const { client, starts } = staleServiceFile();
    await client.prewarm!(["/project"]);
    expect(starts()).toBe(0);
  });

  test("a read that comes with it still starts a stopped service whose file is left behind", async () => {
    const { client, starts } = staleServiceFile();
    const [, listed] = await Promise.all([
      client.prewarm!(["/project"]),
      client.list("opencode", "/project"),
    ]);
    expect(listed).toEqual([model]);
    expect(starts()).toBe(1);
  });

  test("a running service's candidates are kept, so the next read does not ask again", async () => {
    const { client, starts, reads } = staleServiceFile();
    await client.list("opencode", "/other");
    const before = reads();
    await client.prewarm!(["/project"]);
    expect(reads()).toBe(before + 1);
    expect(await client.list("opencode", "/project")).toEqual([model]);
    expect(reads()).toBe(before + 1);
    expect(starts()).toBe(1);
  });

  test("keeps the number of CLIs running at once small", async () => {
    let running = 0;
    let peak = 0;
    const client = createAgentModelsClient({
      installed: () => ({ pi: true, agy: false, claude: false, codex: false, opencode: false }),
      piModels: async () => {
        running += 1;
        peak = Math.max(peak, running);
        await flush();
        running -= 1;
        return table;
      },
    });
    await client.prewarm!(["/a", "/b", "/c", "/d", "/e"]);
    expect(peak).toBe(2);
  });
});
