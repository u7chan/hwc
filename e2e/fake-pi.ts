import { createInterface } from "node:readline";
import {
  DEFAULT_PI_EFFORT,
  PI_EXTRA_MODELS,
  PI_SESSION_MODEL,
  STARTUP_MODELS,
} from "./fixtures/scenario";

// 一覧・RPC・起動の引数で同じ候補を見る。extra は Pi の候補にだけ足す別プロバイダー。
const MODELS = [
  ...STARTUP_MODELS.map(({ provider, id, efforts }) => ({
    provider,
    id,
    efforts: efforts.pi,
  })),
  ...PI_EXTRA_MODELS,
];
const DEFAULT_MODEL = MODELS[0]!;

const args = process.argv.slice(2);
if (args.join(" ") === "--offline --list-models") {
  console.log("provider  model  context  max-out  thinking  images");
  for (const model of MODELS)
    console.log(
      `${model.provider}  ${model.id}  200K  32K  ${model.efforts.length ? "yes" : "no"}  yes`,
    );
  process.exit(0);
}
if (args.slice(0, 4).join(" ") !== "--offline --mode rpc --no-session") process.exit(2);
const requested = args[4] === "--model" ? args[5] : undefined;
// セッションのモデルは `--model` で引けるだけで、一覧（`--list-models`）には出さない。
const selected =
  requested === undefined
    ? undefined
    : [...MODELS, PI_SESSION_MODEL].find((item) => `${item.provider}/${item.id}` === requested);
if (requested !== undefined && selected === undefined) process.exit(2);
const model = selected ?? DEFAULT_MODEL;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line) as { type: string };
  let data: unknown;
  switch (message.type) {
    case "get_available_models":
      data = {
        models: [
          { provider: "anthropic", id: "claude-sonnet-4-5", contextWindow: 200_000 },
          ...MODELS.map(({ provider, id }) => ({ provider, id, contextWindow: 200_000 })),
        ],
      };
      break;
    case "get_state":
      data = {
        model: { provider: model.provider, id: model.id, reasoning: model.efforts.length > 0 },
        // モデル未指定の起動では、実際の起動と同じ既定の effort を返す。
        ...(selected === undefined ? { thinkingLevel: DEFAULT_PI_EFFORT } : {}),
      };
      break;
    case "get_available_thinking_levels":
      data = { levels: model.efforts.length ? model.efforts : ["off"] };
      break;
    default:
      process.exit(2);
  }
  console.log(JSON.stringify({ type: "response", command: message.type, success: true, data }));
}
