import { expect, test } from "bun:test";
import { presetRole, presetRoles } from "../shared/delegate-roles";
import { createAgentModelsClient } from "./agent-models";
import { createTestApp } from "./app.test-helpers";
import { createDelegateRolesStore } from "./delegate-roles";
import { createLaunchDefaultsStore } from "./launch-defaults";
import { createModelAllowlistStore, type ModelAllowlistFile } from "./model-allowlist";

const models = [
  { provider: "example", id: "beam" },
  { provider: "example", id: "beam-large" },
  { provider: "other", id: "beam" },
];

const piTable = `provider  model  context  max-out  thinking  images
example   beam        200K     32K      yes       no
example   beam-large  200K     32K      yes       no
other     beam        200K     32K      no        yes
`;

function memoryFile(
  initial: string | null = null,
  fail: () => boolean = () => false,
): ModelAllowlistFile {
  let stored = initial;
  return {
    read: () => stored,
    write: (raw) => {
      if (fail()) throw new Error("disk full");
      stored = raw;
    },
  };
}

function putJson(body: unknown): RequestInit {
  return {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function appWith(options: {
  allowlist?: ReturnType<typeof createModelAllowlistStore>;
  launchDefaults?: ReturnType<typeof createLaunchDefaultsStore>;
  roles?: ReturnType<typeof createDelegateRolesStore>;
  models?: ReturnType<typeof createAgentModelsClient>;
}) {
  return createTestApp({
    modelAllowlist: options.allowlist ?? createModelAllowlistStore(memoryFile()),
    launchDefaults:
      options.launchDefaults ?? createLaunchDefaultsStore({ read: () => null, write: () => {} }),
    delegateRoles: options.roles ?? createDelegateRolesStore({ read: () => null, write: () => {} }),
    models:
      options.models ??
      createAgentModelsClient({
        piModels: async () => piTable,
        allowlist: () => options.allowlist?.get() ?? {},
      }),
    homeDirectory: "/home/fixture",
  }).app;
}

test("GET /api/model-allowlist returns the raw catalog, the saved list, and who uses which model", async () => {
  const allowlist = createModelAllowlistStore(memoryFile());
  allowlist.set("pi", ["example/beam"]);
  const role = {
    ...presetRole("実装"),
    provider: "pi" as const,
    model: { provider: "example", id: "beam-large" },
    effort: "high",
  };
  const launchDefaults = createLaunchDefaultsStore({
    read: () => null,
    write: () => {},
  });
  launchDefaults.set("pi", { model: { provider: "other", id: "beam" }, effort: null });
  const roles = createDelegateRolesStore({
    read: () => JSON.stringify([...presetRoles().filter((item) => item.name === "レビュー"), role]),
    write: () => {},
  });
  const app = appWith({ allowlist, launchDefaults, roles });

  const response = await app.request("/api/model-allowlist?agent=pi");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    agent: "pi",
    models,
    allowed: ["example/beam"],
    usedBy: {
      "other/beam": ["エージェントの既定"],
      "example/beam-large": ["ロール「実装」"],
    },
  });
});

test("the launch candidates are filtered while the settings screen still sees every model", async () => {
  const allowlist = createModelAllowlistStore(memoryFile());
  allowlist.set("pi", ["example/beam"]);
  const app = appWith({ allowlist });

  expect(await (await app.request("/api/models?agent=pi")).json()).toEqual({
    models: [{ provider: "example", id: "beam" }],
  });
  expect(await (await app.request("/api/model-allowlist?agent=pi")).json()).toMatchObject({
    models,
    allowed: ["example/beam"],
  });
});

test("a broken catalog is reported as null without hiding the saved list", async () => {
  const allowlist = createModelAllowlistStore(memoryFile());
  allowlist.set("pi", ["example/beam"]);
  const app = appWith({
    allowlist,
    models: createAgentModelsClient({
      piModels: async () => {
        throw new Error("pi is down");
      },
    }),
  });

  const response = await app.request("/api/model-allowlist?agent=pi");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    agent: "pi",
    models: null,
    allowed: ["example/beam"],
    usedBy: {},
  });
});

test("PUT /api/model-allowlist saves one agent and can remove the restriction", async () => {
  const allowlist = createModelAllowlistStore(memoryFile());
  const app = appWith({ allowlist });

  const saved = await app.request(
    "/api/model-allowlist",
    putJson({ agent: "pi", allowed: ["example/beam", "example/beam"] }),
  );
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ allowed: ["example/beam"] });
  expect(allowlist.get()).toEqual({ pi: ["example/beam"] });

  const cleared = await app.request(
    "/api/model-allowlist",
    putJson({ agent: "pi", allowed: null }),
  );
  expect(cleared.status).toBe(200);
  expect(await cleared.json()).toEqual({ allowed: null });
  expect(allowlist.get()).toEqual({});
});

test.each([
  { agent: "pi", allowed: [] },
  { agent: "pi", allowed: ["broken"] },
  { agent: "pi", allowed: ["--help/beam"] },
  { agent: "shell", allowed: ["example/beam"] },
  { agent: "pi" },
  { allowed: ["example/beam"] },
  [],
])("PUT /api/model-allowlist refuses %j and keeps the saved list", async (body) => {
  const allowlist = createModelAllowlistStore(memoryFile());
  allowlist.set("pi", ["example/beam"]);
  const app = appWith({ allowlist });

  const response = await app.request("/api/model-allowlist", putJson(body));

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(allowlist.get()).toEqual({ pi: ["example/beam"] });
});

test("PUT /api/model-allowlist reports a failed write and keeps the saved list", async () => {
  let fail = false;
  const allowlist = createModelAllowlistStore(memoryFile(null, () => fail));
  allowlist.set("pi", ["example/beam"]);
  fail = true;
  const app = appWith({ allowlist });

  const response = await app.request(
    "/api/model-allowlist",
    putJson({ agent: "pi", allowed: ["other/beam"] }),
  );

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "settings_unavailable" });
  expect(allowlist.get()).toEqual({ pi: ["example/beam"] });
});

test("GET /api/model-allowlist needs a known agent", async () => {
  const app = appWith({});
  expect((await app.request("/api/model-allowlist?agent=shell")).status).toBe(400);
  expect((await app.request("/api/model-allowlist")).status).toBe(400);
});

test("PUT /api/model-allowlist requires a JSON body", async () => {
  const app = appWith({});
  const response = await app.request("/api/model-allowlist", {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ agent: "pi", allowed: ["example/beam"] }),
  });
  expect(response.status).toBe(415);
});
