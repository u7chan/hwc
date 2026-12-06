import { expect, expectTypeOf, test } from "bun:test";
import type { ClientResponse } from "hono/client";
import { folderTrustAnswer, inputRequest } from "./panes";
import { OUTPUT_LINES, outputRequest } from "./panes-read";
import { createApiClient, paneParam } from "../api";

const api = createApiClient("http://localhost");

test("the effort request keeps the pane id and namespaced model in their own URL parts", () => {
  const url = api.api.panes[":id"].efforts.$url({
    ...paneParam("w1/p2"),
    query: { agent: "pi", provider: "example", model: "@demo/beam" },
  });
  expect(url.pathname).toBe("/api/panes/w1%2Fp2/efforts");
  expect(url.searchParams.get("model")).toBe("@demo/beam");
});

test("the JSON pane routes expose their media type rejection through RPC", () => {
  type PaneRoutes = (typeof api.api.panes)[":id"];
  type JsonAction =
    | "input"
    | "stop"
    | "clear-output"
    | "focus"
    | "close"
    | "exit"
    | "create-tab"
    | "confirm-folder-trust";
  type Rejections = {
    [Action in JsonAction]: Extract<
      Awaited<ReturnType<PaneRoutes[Action]["$post"]>>,
      { status: 415 }
    >;
  };
  type Rejection = ClientResponse<{ error: string }, 415, "json">;

  expectTypeOf<Rejections>().toEqualTypeOf<Record<JsonAction, Rejection>>();
});

test("a folder trust confirmation that changed before the answer is not a failed send", () => {
  expect(folderTrustAnswer(409)).toBe("changed");
  expect(folderTrustAnswer(200)).toBe("answered");
  expect(() => folderTrustAnswer(502)).toThrow();
});

test("the output request asks for the recent lines of the pane", () => {
  const url = api.api.panes[":id"].output.$url(outputRequest("w1:p2"));

  expect(url.pathname).toBe("/api/panes/w1%3Ap2/output");
  expect(url.searchParams.get("source")).toBe("recent");
  expect(url.searchParams.get("lines")).toBe(String(OUTPUT_LINES));
});

test("the request builders keep the pane id in a single path segment", () => {
  expect(paneParam("w1/p2")).toEqual({ param: { id: "w1%2Fp2" } });
  // どのルートも paneParam を 1 度だけ通す。id に / や : が入っても経路は増えない。
  const paneRoutes = (action: string) => `/api/panes/w1%2Fp2/${action}`;
  expect(api.api.panes[":id"].output.$url(outputRequest("w1/p2")).pathname).toBe(
    paneRoutes("output"),
  );
  expect(api.api.panes[":id"].input.$url(inputRequest("w1/p2", "hi")).pathname).toBe(
    paneRoutes("input"),
  );
  expect(api.api.panes[":id"].focus.$url(paneParam("w1/p2")).pathname).toBe(paneRoutes("focus"));
  expect(api.api.panes[":id"].stop.$url(paneParam("w1/p2")).pathname).toBe(paneRoutes("stop"));
  expect(api.api.panes[":id"]["clear-output"].$url(paneParam("w1/p2")).pathname).toBe(
    paneRoutes("clear-output"),
  );
  expect(api.api.panes[":id"].close.$url(paneParam("w1/p2")).pathname).toBe(paneRoutes("close"));
  expect(api.api.panes[":id"]["create-tab"].$url(paneParam("w1/p2")).pathname).toBe(
    paneRoutes("create-tab"),
  );
});

test("the input request keeps the pane id and JSON body together", () => {
  expect(inputRequest("w1:p2", "hi")).toEqual({
    param: { id: "w1%3Ap2" },
    json: { text: "hi", submit: true },
  });
  expect(inputRequest("w1:p2", "hi", ["a.png"])).toEqual({
    param: { id: "w1%3Ap2" },
    json: { text: "hi", submit: true, attachments: ["a.png"] },
  });
});
