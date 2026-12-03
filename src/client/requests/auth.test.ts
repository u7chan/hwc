import { expect, test } from "bun:test";
import { loginOutcome, registerOutcome } from "./auth";

test("a login answer is told apart by its status", () => {
  expect(loginOutcome(200)).toBe("ok");
  expect(loginOutcome(401)).toBe("wrong_pin");
  expect(loginOutcome(409)).toBe("not_registered");
  expect(loginOutcome(429)).toBe("too_many_attempts");
});

test("any other login answer is a failure to reach the server, not a wrong PIN", () => {
  for (const status of [400, 415, 500, 502]) {
    expect(loginOutcome(status)).toBe("failed");
  }
});

test("a registration answer tells a taken PIN apart from a failure", () => {
  expect(registerOutcome(200)).toBe("ok");
  expect(registerOutcome(409)).toBe("already_registered");
  for (const status of [400, 401, 415, 500, 502]) {
    expect(registerOutcome(status)).toBe("failed");
  }
});
