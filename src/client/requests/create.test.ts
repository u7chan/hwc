import { expect, test } from "bun:test";
import { CREATE_TIMEOUT_MS, MODEL_CREATE_TIMEOUT_MS } from "./create";

test("model-specific creation also covers candidate lookup and session preparation", () => {
  expect(MODEL_CREATE_TIMEOUT_MS).toBeGreaterThan(CREATE_TIMEOUT_MS + 53_000);
});

test("the create timeout leaves room for the agent start wait", () => {
  expect(CREATE_TIMEOUT_MS).toBeGreaterThan(59_000);
});
