import { expect, test } from "bun:test";
import { loginOutcome } from "./auth";

test("a login answer is told apart by its status", () => {
  expect(loginOutcome(200)).toBe("ok");
  expect(loginOutcome(401)).toBe("wrong_pin");
  expect(loginOutcome(429)).toBe("too_many_attempts");
});

test("any other login answer is a failure to reach the server, not a wrong PIN", () => {
  for (const status of [400, 415, 500, 502]) {
    expect(loginOutcome(status)).toBe("failed");
  }
});
