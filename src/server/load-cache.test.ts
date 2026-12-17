import { expect, test } from "bun:test";
import { createLoadCache } from "./load-cache";

test("a value is loaded once per key until its TTL passes", async () => {
  let at = 0;
  let calls = 0;
  const cache = createLoadCache<number>({ ttlMs: 10, now: () => at });
  const load = async () => ++calls;
  expect(await cache.get("a", load)).toBe(1);
  expect(await cache.get("a", load)).toBe(1);
  expect(await cache.get("b", load)).toBe(2);
  at = 10;
  expect(await cache.get("a", load)).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(await cache.get("a", load)).toBe(3);
});

test("a loader that throws synchronously is a failure, not a kept value", async () => {
  const cache = createLoadCache<number>({ ttlMs: 10 });
  const broken = (() => {
    throw new Error("broken");
  }) as () => Promise<number>;
  await expect(cache.get("a", broken)).rejects.toThrow("broken");
  expect(await cache.get("a", async () => 1)).toBe(1);
});

test("concurrent reads share one load, and one failure, but the next read after it loads again", async () => {
  let calls = 0;
  let fail!: (error: Error) => void;
  const cache = createLoadCache<number>({ ttlMs: 10 });
  const load = () => {
    calls += 1;
    return calls === 1
      ? new Promise<number>((_resolve, reject) => {
          fail = reject;
        })
      : Promise.resolve(calls);
  };
  const reads = Promise.allSettled([cache.get("a", load), cache.get("a", load)]);
  fail(new Error("failed"));
  expect((await reads).map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(calls).toBe(1);
  expect(await cache.get("a", load)).toBe(2);
});

test("a refresh failure keeps the old value,", async () => {
  let calls = 0;
  let fail = false;
  const cache = createLoadCache<number>({ ttlMs: 10 });
  const load = async () => {
    calls += 1;
    if (fail) throw new Error("failed");
    return calls;
  };
  expect(await cache.get("a", load)).toBe(1);
  fail = true;
  await expect(cache.get("a", load, { refresh: true })).rejects.toThrow("failed");
  expect(await cache.get("a", load)).toBe(1);
  expect(calls).toBe(2);
});

test("warm keeps a value for the next get, and neither a failure nor a loading get is shared with it", async () => {
  let calls = 0;
  const cache = createLoadCache<number>({ ttlMs: 10 });
  await expect(
    cache.warm("a", async () => {
      throw new Error("failed");
    }),
  ).rejects.toThrow("failed");
  await cache.warm("a", async () => ++calls);
  expect(await cache.get("a", async () => ++calls)).toBe(1);
  await cache.warm("a", async () => ++calls);
  expect(calls).toBe(1);

  let finish!: (value: number) => void;
  const getting = cache.get("b", () => new Promise<number>((done) => (finish = done)));
  await cache.warm("b", async () => 99);
  finish(2);
  expect(await getting).toBe(2);
  expect(await cache.get("b", async () => 3)).toBe(2);
});
