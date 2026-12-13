import { expect, test } from "bun:test";
import {
  type DelegateRole,
  MAX_ROLE_PROMPT_LENGTH,
  presetRole,
  presetRoles,
} from "../shared/delegate-roles";
import { createTestApp } from "./app.test-helpers";
import { createDelegateRolesStore } from "./delegate-roles";

const RESEARCH: DelegateRole = {
  name: "調査",
  hint: "",
  provider: "pi",
  endpoint: null,
  model: null,
  effort: null,
  prompt: "",
};

function createFakeRoles(fail: () => boolean = () => false) {
  return createDelegateRolesStore({
    read: () => null,
    write: () => {
      if (fail()) throw new Error("disk full");
    },
  });
}

function putJson(body: unknown): RequestInit {
  return {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("GET /api/delegate-roles starts with the two preset roles, without caching", async () => {
  const { app } = createTestApp({ delegateRoles: createFakeRoles() });

  const response = await app.request("/api/delegate-roles");

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ roles: presetRoles() });
});

test("PUT /api/delegate-roles replaces the whole list and returns it", async () => {
  const delegateRoles = createFakeRoles();
  const { app } = createTestApp({ delegateRoles });

  const response = await app.request(
    "/api/delegate-roles",
    putJson({ roles: [...presetRoles(), RESEARCH] }),
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ roles: [...presetRoles(), RESEARCH] });
  expect(delegateRoles.get()).toEqual([...presetRoles(), RESEARCH]);
});

test.each(["codex", "opencode"] as const)(
  "PUT /api/delegate-roles accepts a role on %s",
  async (provider) => {
    const delegateRoles = createFakeRoles();
    const { app } = createTestApp({ delegateRoles });
    const role = { ...RESEARCH, provider, prompt: "根拠を返す。" };

    const response = await app.request(
      "/api/delegate-roles",
      putJson({ roles: [...presetRoles(), role] }),
    );

    expect(response.status).toBe(200);
    expect(delegateRoles.get()).toEqual([...presetRoles(), role]);
  },
);

test("PUT /api/delegate-roles refuses a list without a preset role, since presets cannot be deleted", async () => {
  const delegateRoles = createFakeRoles();
  const { app } = createTestApp({ delegateRoles });

  const response = await app.request(
    "/api/delegate-roles",
    putJson({ roles: [presetRole("実装"), RESEARCH] }),
  );

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(delegateRoles.get()).toEqual(presetRoles());
});

test("PUT /api/delegate-roles refuses an oversized prompt and keeps the old list", async () => {
  const delegateRoles = createFakeRoles();
  const { app } = createTestApp({ delegateRoles });

  const response = await app.request(
    "/api/delegate-roles",
    putJson({
      roles: [...presetRoles(), { ...RESEARCH, prompt: "x".repeat(MAX_ROLE_PROMPT_LENGTH + 1) }],
    }),
  );

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_request" });
  expect(delegateRoles.get()).toEqual(presetRoles());
});

test("PUT /api/delegate-roles keeps the old list when it cannot write the file", async () => {
  const delegateRoles = createFakeRoles(() => true);
  const { app } = createTestApp({ delegateRoles });

  const response = await app.request(
    "/api/delegate-roles",
    putJson({ roles: [...presetRoles(), RESEARCH] }),
  );

  expect(response.status).toBe(500);
  expect(delegateRoles.get()).toEqual(presetRoles());
});
