import { expect, test } from "bun:test";
import { flyoutPlacement, MENU_GAP, MENU_MARGIN, MENU_MIN_WIDTH, menuPlacement } from "./Menu";

const viewport = { width: 390, height: 844 };
const MENU_HEIGHT = 96;

test("the menu sits just below the trigger when there is room", () => {
  const placement = menuPlacement(
    { top: 100, bottom: 200, left: 0, right: viewport.width - 24 },
    viewport,
    MENU_HEIGHT,
  );

  expect(placement).toEqual({ top: 200 + MENU_GAP, right: 24 });
});

test("the menu moves up when it would run off the bottom of the screen", () => {
  const placement = menuPlacement(
    { top: viewport.height - 50, bottom: viewport.height - 10, left: 0, right: 24 },
    viewport,
    MENU_HEIGHT,
  );

  expect(placement.top).toBe(viewport.height - MENU_HEIGHT - MENU_MARGIN);
});

test("the menu moves in when the trigger sits too close to the left edge", () => {
  // 右端をトリガーに合わせると、メニューの左端が画面からはみ出す幅しかない。
  const placement = menuPlacement(
    { top: 50, bottom: 100, left: 0, right: 100 },
    viewport,
    MENU_HEIGHT,
  );

  expect(placement.right).toBe(viewport.width - MENU_MIN_WIDTH - MENU_MARGIN);
});

test("the menu leaves a margin at the right edge", () => {
  const placement = menuPlacement(
    { top: 50, bottom: 100, left: 0, right: viewport.width },
    viewport,
    MENU_HEIGHT,
  );

  expect(placement.right).toBe(MENU_MARGIN);
});

test("a menu wider than the minimum uses its measured width", () => {
  const placement = menuPlacement(
    { top: 50, bottom: 100, left: 0, right: 100 },
    viewport,
    340,
    300,
  );

  expect(placement.right).toBe(viewport.width - 300 - MENU_MARGIN);
});

test("a tall menu stays below the top margin in a short viewport", () => {
  const placement = menuPlacement(
    { top: 100, bottom: 200, left: 0, right: 300 },
    { width: 320, height: 240 },
    300,
    304,
  );

  expect(placement).toEqual({ top: MENU_MARGIN, right: MENU_MARGIN });
});

test("a menu above the trigger ends just above it", () => {
  const placement = menuPlacement(
    { top: 700, bottom: 744, left: 0, right: viewport.width - 8 },
    viewport,
    MENU_HEIGHT,
    220,
    "above",
  );

  expect(placement).toEqual({ top: 700 - MENU_GAP - MENU_HEIGHT, right: 8 });
});

test("an above menu stays below the top margin", () => {
  const placement = menuPlacement(
    { top: 20, bottom: 64, left: 0, right: 24 },
    viewport,
    MENU_HEIGHT,
    220,
    "above",
  );

  expect(placement.top).toBe(MENU_MARGIN);
});

test("a start-aligned menu begins at the trigger's left edge", () => {
  const placement = menuPlacement(
    { top: 700, bottom: 744, left: 24, right: 56 },
    viewport,
    MENU_HEIGHT,
    220,
    "above",
    "start",
  );

  expect(placement.right).toBe(viewport.width - 24 - 220);
});

test("a start-aligned menu moves in when the trigger sits near the right edge", () => {
  const placement = menuPlacement(
    { top: 700, bottom: 744, left: viewport.width - 40, right: viewport.width - 8 },
    viewport,
    MENU_HEIGHT,
    220,
    "above",
    "start",
  );

  expect(placement.right).toBe(MENU_MARGIN);
});

const wide = { width: 1280, height: 800 };
const flyout = { width: 264, height: 220 };
const INSET = 9;

test("the flyout opens to the right of the menu with its first row level with the item", () => {
  const placement = flyoutPlacement({ top: 200 }, { left: 8, right: 300 }, wide, flyout, INSET);

  expect(placement).toEqual({ top: 200 - INSET, left: 300 + MENU_GAP });
});

test("the flyout opens to the left when the right side has no room", () => {
  const placement = flyoutPlacement({ top: 200 }, { left: 1000, right: 1272 }, wide, flyout, INSET);

  expect(placement.left).toBe(1000 - MENU_GAP - flyout.width);
});

test("the flyout overlaps the menu inside the screen when neither side has room", () => {
  const placement = flyoutPlacement(
    { top: 200 },
    { left: 100, right: 400 },
    { width: 500, height: 800 },
    flyout,
    INSET,
  );

  expect(placement.left).toBe(500 - flyout.width - MENU_MARGIN);
});

test("the flyout moves up when the item sits near the bottom of the screen", () => {
  const placement = flyoutPlacement({ top: 720 }, { left: 8, right: 300 }, wide, flyout, INSET);

  expect(placement.top).toBe(wide.height - flyout.height - MENU_MARGIN);
});

test("a flyout taller than the screen starts at the top margin", () => {
  const placement = flyoutPlacement(
    { top: 100 },
    { left: 8, right: 300 },
    { width: 1280, height: 200 },
    flyout,
    INSET,
  );

  expect(placement.top).toBe(MENU_MARGIN);
});
