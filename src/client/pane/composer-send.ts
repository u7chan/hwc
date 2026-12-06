import type { AttachedFile } from "../attachment-store";
import { type CommandId, commandSendText, commandText } from "../commands";

// 送信の起点。何を送るかはここで決まる。
export type SendSource =
  | { kind: "draft"; draft: string; attachments: readonly AttachedFile[] }
  | { kind: "chip"; id: CommandId; draft: string }
  | { kind: "menu"; id: CommandId };

// コマンドの送り口。チップは入力欄から、menu は見出しメニューの項目から来る。menu を押せるかの
// 判断は、メニューを組み立てる側が持つ。
export type CommandSource = Exclude<SendSource["kind"], "draft">;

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

// 主ボタン（送信・停止）の見え方。押すと何が起きるかは view を見る PaneComposer が決める。
export type SendButtonView = {
  // 押すと停止になるか。停止の応答待ちと送信中は、送信ボタンのまま無効にする。
  stopButton: boolean;
  // true の間は、「起動中」などのまま何も起きない。
  disabled: boolean;
};

export type SendButtonGate = {
  // 止められる状態か（送る内容が無く、実行中）。
  stop: boolean;
  // 送信中か、停止の応答待ち。
  busy: boolean;
  // SubmitGate.launchBlocked と同じ。
  launchBlocked: boolean;
  // Enter と同じ判定（canSubmitComposer）でなければならない。
  canSubmit: boolean;
};

// 起動の待ちは停止も受け付けない。押せてしまうと「起動中」のまま、停止と分からない
// うちに前景のコマンドを中断できる。
export function sendButtonView(gate: SendButtonGate): SendButtonView {
  const stopButton = gate.stop && !gate.busy;
  return { stopButton, disabled: gate.launchBlocked || (!stopButton && !gate.canSubmit) };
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
