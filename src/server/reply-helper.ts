import { createHash } from "node:crypto";
import { join } from "node:path";
import { createStateFileOnce } from "./state-file";

// 本文の JSON エスケープをモデルに任せないよう、標準入力の本文から hwc の `delegate_reply` を呼ぶ。
// 名乗るペイン ID は引数で受ける。OpenCode のシェルツールは、TUI のペインではなく共有サービスの
// 環境で動くので、`HERDR_PANE_ID` は使えない。
function helperSource(url: string): string {
  return `const [pane, target, status] = process.argv.slice(2);
const body = await Bun.stdin.text();
let text = JSON.stringify({ sent: false, message: "届いたか分かりません。確かめるまで再送しないでください。" });
let ok = false;
try {
  const response = await fetch(${JSON.stringify(url)}, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hwc-pane": pane ?? "" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "delegate_reply", arguments: { target, status, body } },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = (await response.json().catch(() => null))?.result;
  text =
    result?.content?.[0]?.text ??
    JSON.stringify({ sent: false, message: "hwc の入口が受け付けませんでした（" + response.status + "）。" });
  ok = result !== undefined && !result.isError;
} catch {}
// process.exit は、パイプへの書き込みが終わる前に打ち切ることがある。自然に終わらせる。
console.log(text);
process.exitCode = ok ? 0 : 1;
`;
}

const SAFE = /^[\w@%+=:,./-]+$/;

function shellWord(value: string): string {
  return SAFE.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

// OpenCode がペインから返却するコマンド（呼び出すペインの ID まで）。ファイルは内容ごとに 1 つ作り、
// 書き換えも削除もしない（role-prompt-file.ts と同じ）。入口の URL が変われば別のファイルになる。
// 入口が無い（無効、または待ち受ける前）ときは null。runtime は、シェルの PATH に頼らない絶対パス。
export function ensureReplyCommand(
  stateRoot: string,
  entrance: { url: string } | null,
  paneId: string,
  runtime: string = process.execPath,
): string | null {
  if (entrance === null) return null;
  const source = helperSource(entrance.url);
  const name = createHash("sha256").update(source).digest("hex").slice(0, 32);
  const path = join(stateRoot, "mcp-reply", `${name}.mjs`);
  // 案内は 1 行に収める。改行などの制御文字を含む値は、引用しても使わない。
  if ([runtime, path, paneId].some((word) => /\p{Cc}/u.test(word))) return null;
  createStateFileOnce(path, source, 0o600);
  return [runtime, path, paneId].map(shellWord).join(" ");
}
