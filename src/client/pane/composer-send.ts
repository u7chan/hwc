import type { AttachedFile } from "../attachment-store";
import { type CommandId, commandSendText, commandText } from "../commands";

// 送信の起点。何を送るかはここで決まる。
export type SendSource =
  | { kind: "draft"; draft: string; attachments: readonly AttachedFile[] }
  | { kind: "chip"; id: CommandId; draft: string }
  | { kind: "menu"; id: CommandId };

export type ComposerSend = {
  text: string;
  // 一緒に送る添付の名前。保存が終わるまでは名前が無いので、その間は送らない。
  names: string[];
};

// 送信してよいかの材料。送信ボタンの disabled と Enter の両方がこの判定を通る。
// 片方だけを直すと、停止の応答待ちにボタンは無効なのに Enter で送れてしまう。
export type SubmitGate = {
  // 入力欄ごと閉じているか（質問・承認の待ち、閲覧のみ）。
  inputDisabled: boolean;
  // 起動の待ち・失敗で、送信を受け付けないか。
  launchBlocked: boolean;
  // 本文か編集の送信中。
  sending: boolean;
  // 停止の応答待ち。
  stopping: boolean;
  // 主ボタンが停止になっているか。停止は送信ではない。
  stop: boolean;
  // 本文・添付・チップのどれかを送れる状態か。
  sendable: boolean;
};

// 止めている最中と、送っている最中は送らない。空の下書きではボタンも Enter も
// 何もしない。下書きは残るので、送れる状態に戻ればそのまま送れる。
export function canSubmitComposer(gate: SubmitGate): boolean {
  return (
    !gate.inputDisabled &&
    !gate.launchBlocked &&
    !gate.sending &&
    !gate.stopping &&
    !gate.stop &&
    gate.sendable
  );
}

// 添付は入力欄の本文にだけ付く。チップは書きかけの本文を compact の指示として後ろに
// 付け、メニューの項目はコマンド文字列だけを送る。書きかけの本文と添付は、チップと
// メニューでは次のメッセージのために残す。
export function composerSend(source: SendSource): ComposerSend {
  switch (source.kind) {
    case "draft":
      return {
        text: source.draft,
        names: source.attachments.flatMap((item) => (item.name === null ? [] : [item.name])),
      };
    case "chip":
      return { text: commandSendText(source.id, source.draft), names: [] };
    case "menu":
      return { text: commandText(source.id), names: [] };
  }
}
