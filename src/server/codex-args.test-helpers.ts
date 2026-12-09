import { expect } from "bun:test";

// hwc が起動する Codex に常に付く引数。ノートの本文は create-pane.test.ts で確かめる。
export const CODEX_BASE_ARGS = [
  "--no-daemon",
  "--config",
  "check_for_update_on_startup=false",
  "--config",
  expect.stringContaining("developer_instructions="),
];
