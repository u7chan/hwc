import { expect, test } from "bun:test";
import { githubItemClick } from "./GitHubMenu";

const base = { wide: true, keyboard: false, open: false, openedByHover: false };

test("Enter or Space on the GitHub item moves into the card, even when hover already opened it", () => {
  expect(githubItemClick({ ...base, keyboard: true })).toBe("enter");
  expect(githubItemClick({ ...base, keyboard: true, open: true, openedByHover: true })).toBe(
    "enter",
  );
  expect(githubItemClick({ ...base, keyboard: true, open: true })).toBe("enter");
});

test("the first click after hover opened the card keeps it open", () => {
  expect(githubItemClick({ ...base, open: true, openedByHover: true })).toBe("keep");
});

test("a click opens and closes the card", () => {
  expect(githubItemClick(base)).toBe("toggle");
  expect(githubItemClick({ ...base, open: true })).toBe("toggle");
});

test("on narrow screens a key press opens the sheet like a tap", () => {
  expect(githubItemClick({ ...base, wide: false, keyboard: true })).toBe("toggle");
});
