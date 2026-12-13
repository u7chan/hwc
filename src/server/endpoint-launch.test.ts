import { describe, expect, test } from "bun:test";
import type { EndpointView } from "../shared/endpoints";
import { type EndpointSelection, resolveEndpointLaunch } from "./endpoint-launch";

const endpoint: EndpointView = {
  id: "abc",
  name: "テスト接続先",
  url: "https://api.example.com",
  keyHint: "…0001",
  models: [
    { id: "with-effort", efforts: ["low", "high"] },
    { id: "without-effort", efforts: [] },
  ],
};

const selection = (overrides: Partial<EndpointSelection> = {}): EndpointSelection => ({
  endpointId: "abc",
  model: "with-effort",
  effort: "high",
  ...overrides,
});

describe("matching a launch request with the registered endpoint", () => {
  test("a registered model and effort launch against the endpoint's URL", () => {
    expect(resolveEndpointLaunch([endpoint], selection())).toEqual({
      endpoint: { ...selection(), url: "https://api.example.com" },
    });
  });

  test("a model without efforts launches with none", () => {
    const request = selection({ model: "without-effort", effort: null });

    expect(resolveEndpointLaunch([endpoint], request)).toEqual({
      endpoint: { ...request, url: "https://api.example.com" },
    });
  });

  test.each([
    ["an unregistered model", selection({ model: "other" })],
    ["an unregistered effort", selection({ effort: "max" })],
    ["no effort for a model that has them", selection({ effort: null })],
    ["an effort for a model that has none", selection({ model: "without-effort" })],
  ])("%s is refused rather than replaced", (_name, request) => {
    expect(resolveEndpointLaunch([endpoint], request)).toEqual({
      error: "endpoint_model_unavailable",
    });
  });

  test("a removed endpoint is refused", () => {
    expect(resolveEndpointLaunch([], selection())).toEqual({ error: "endpoint_not_found" });
  });

  test("an endpoint whose key cannot be read is refused", () => {
    expect(resolveEndpointLaunch([{ ...endpoint, keyHint: null }], selection())).toEqual({
      error: "endpoint_key_unavailable",
    });
  });
});
