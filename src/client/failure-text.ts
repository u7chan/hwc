import type { PaneCloseAction } from "../shared/pane-close";

// 同じ失敗を別のダイアログで言い直さない。文言を直すときはこのファイルだけを直す。

// 入力の不備。どの操作から来ても、直すべきは同じフォームの中身。
export const INVALID_REQUEST_NOTICE = "入力内容を確認してください。";

// 対象のペインがもう無い。開き直す以外に打つ手が無いので、操作の種類によらず同じ言い方にする。
export const PANE_NOT_FOUND_NOTICE = "ペインが見つかりませんでした。";

// 閉じる要求は通らなかった。ペインは残っているので、同じ操作をもう一度試せる。
export const CLOSE_FAILED_NOTICE = "閉じられませんでした。もう一度お試しください。";

// 終了を確かめられなかった。要求を送れなかった場合と、送ったのに終わらなかった場合の両方で、
// ペインにはエージェントが残る。再試行は画面を閉じてやり直すので、効くことがある。
export const EXIT_FAILED_NOTICE =
  "終了を確認できませんでした。もう一度お試しいただくか、Herdr 側の状態を確認してください。";

// スペースは残っているが、閉じられなかった。作業ディレクトリの状態は Herdr が持つ。
export const CLOSE_SPACE_FAILED_NOTICE = "閉じられませんでした。Herdr 側の状態を確認してください。";

// 削除できなかった。チェックアウトが残っているかは Herdr 側で決まる。
export const REMOVE_WORKTREE_FAILED_NOTICE =
  "削除できませんでした。Herdr 側の状態を確認してください。";

// ペインを閉じる要求の失敗は、閉じるか終了を要求するかで次の一手が違う。
export function closeFailureNotice(action: PaneCloseAction): string {
  return action === "exit" ? EXIT_FAILED_NOTICE : CLOSE_FAILED_NOTICE;
}

// 名前を付け直せなかった。ペインの名前は変わっていないので、同じ操作をもう一度試せる。
// status は postStatus の値。0 は通信の失敗と打ち切り。
export function renameFailureNotice(status: number): string {
  switch (status) {
    case 404:
      return PANE_NOT_FOUND_NOTICE;
    case 400:
      return INVALID_REQUEST_NOTICE;
    default:
      return "名前を変更できませんでした。もう一度お試しください。";
  }
}

// 接続先を指定した起動を BFF が断った理由。タブの作成と起動の両方で返る。
export const ENDPOINT_NOTICES = {
  endpoint_not_found: "選んだ接続先は削除されています。選び直してください。",
  endpoint_key_unavailable: "接続先のキーを読めません。設定でキーを入れ直してください。",
  endpoint_model_unavailable:
    "選んだモデルかエフォートは、この接続先に登録されていません。選び直してください。",
} as const;
