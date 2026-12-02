# ペインへ送るのは入力欄の文字列と、状態を確かめた固定のキーだけにする

- Status: Accepted

## Context

hwc は TUI の全機能の再現を目指さない。TUI のキー操作を汎用に送れるようにすると、ピッカーやダイアログを開いたまま GUI から選べず、取り消しもできない状態を作る。スマホには矢印キーも無い。

Herdr は最後のタブの最後のペインを閉じると、スペースごと消す。

キーには副作用がある。止まっているエージェントへの Esc は入力欄やダイアログを閉じ、シェルのプロンプトへの C-c は入力中の行を消す。Ctrl+D は、pi では入力が空のときだけ終了し、シェルへ届くとシェル自体を終了させる。Herdr の読み取りとキー送信は原子的でなく、画面が古いままのクリックも起きる。

`/quit` は、送れたことと終了したことが別になる。agy の `/usage` のようにキーを奪う画面は、送った文字を捨てる。Herdr はその画面を `idle` のままにし、`agent.prompt` も成功を返す。手元の端末を見られない利用者は、終了していないことに気づけない。

## Decision

- 入力欄の文字列は解釈せず、そのまま Herdr の送信で送る。hwc は各 CLI の TUI コマンドの一覧を持たない。例外は hwc が存在を知っている会話コマンド `/new` と `/compact` だけで、送る文字列は `src/shared/agent-commands.ts` の表に固定する。OpenCode は入力した `/` を候補メニューにするため、文字列を送った後に候補が開くのを待って Enter をもう 1 回送る。もう 1 つの例外は Claude のモデルと effort の切り替えで、BFF が候補にある値だけから `/model <alias>` と `/effort <level>` を組み立てて、同じ送信で送る（[Claude](claude-integration.md)）
- Antigravity と OpenCode は `/new` の後、最初の発言まで新しい会話 ID を Herdr に報告しない。BFF は `/new` の送信が通ったときだけ旧 ID を一時的に預かり、ID が変わるまで全端末へ空の会話を返す。CLI のコマンド実行自体は確認できないので、次の入力から 60 秒経っても ID が変わらなければ旧 ID の会話へ戻す。預かりは BFF のプロセス内だけに置き、ペインが消えるか別のエージェントに変われば捨てる（[Antigravity](antigravity-integration.md)、[OpenCode](opencode-integration.md)）
- 任意のキーを送る機能は持たない。hwc が送るキーは次に限り、いずれも BFF が直前の状態を確かめてから送る
  - 停止: エージェントには Esc を、`agentStatus === "working"` のときだけ送る。OpenCode は 1 回目の Esc で「esc again to interrupt」の中断確認になるため、2 回送る。シェルには C-c を、前景プロセスがシェルと別のときだけ送る。条件を満たさない要求はキーを送らずに成功として返す
  - 終了の再送: `/quit` を送ったあと、`/quit` を送った相手（エージェントの種別）が状態から消えるのを上限まで待つ。同じペインで別のエージェントに入れ替わっていれば、消えたものとして扱い、何も送らない。消えず、`agentStatus` が `idle` か `done` のときだけ、Esc を 1 回送り、相手がまだ同じペインにいることを確かめ直してから `/quit` を 1 回だけ送り直し、もう一度待つ。`working` には `/quit` が待ち行列に入っただけの場合があり、Esc は作業を止めるので送らない。`blocked` と `unknown` は画面を判別できないので送らない
  - OpenCode の `/new` `/compact` の確定: 文字列と Enter を送り、TUI が候補メニューを描くのを待ってから Enter を 1 回だけ送る。候補が開かなかった場合に本文を二重に送らないよう、確定の Enter は候補が出るコマンドにだけ送る
  - 既知のフォルダ信頼確認への回答: Enter を 1 回だけ送る。BFF が `pane.read` の `detection` から確認画面を照合して識別子を発行し、回答 API は識別子だけを受ける。照合の条件はエージェントごとの ADR（[Codex](codex-integration.md)、[pi](pi-integration.md)、[Antigravity](antigravity-integration.md)）が定める。同じペインの判定と回答は直列化し、送信結果が不明でも再送しない
  - Claude の AskUserQuestion への回答: Esc でダイアログを閉じ、閉じたことを transcript で確かめてから本文を送る（[Claude](claude-integration.md)）
  - Antigravity の承認への回答: 画面に `Run this command?` と `> 1. Yes, run command`、`2.` `3.`、`4. No, cancel`、フッター、`esc to cancel` が揃い、カーソルが 1 番にあるときだけ、`enter`（1 回だけの承認）か `esc`（取り消し）を 1 回だけ送る。`2` `3` の「常に許可」「settings へ保存」は送らない。ダイアログが画面から消えるまで待ち、確かめられなければ再送しない（[Antigravity](antigravity-integration.md)）
  - Codex の承認への回答: 画面に `Would you like to run the following command?` と `› 1. Yes, proceed (y)`、2 番の選択肢、`3. No, and tell Codex what to do differently (esc)`、フッターが揃い、カーソルが 1 番にあるときだけ、`enter`（1 回だけの承認）か `esc`（取り消し）を 1 回だけ送る。`p`（今後は確認しない）は送らない。ダイアログが画面から消えるまで待ち、確かめられなければ再送しない（[Codex](codex-integration.md)）
  - Antigravity の `ask_question` への回答: ダイアログを `down` `space` `enter` で操作する。Esc は「スキップ」という結果になり、モデルが次のターンを続けるので使わない。BFF が transcript の pending と `pane.read` の画面を読み、ダイアログが 1 ページ目の先頭の項目にカーソルがあり、質問数が合うときだけ、pending の質問と選択肢から組んだキー列を送る。キー列はクライアントから受けず、回答（ラベルか自由入力）から BFF が作る。自由入力の本文は `pane.send_input` で打ち、キーとして解釈させない。結果が transcript に現れて pending が消えるまで待ち、キーの途中で失敗しても再送しない（[Antigravity](antigravity-integration.md)）
  - pi の `ask_user` への回答: キーも本文も送らず、`<session path>.ask.answer.json` だけを書く。`blocked` の pi への通常入力と過去発言の編集は 409 で拒否する（[pi](pi-integration.md)）
  - Claude のモデルと effort の切り替えで、確かめられなかったときに、開いたままの確認ダイアログを閉じる: Esc を、`agentStatus === "blocked"` で、頼んでから新しい発言も応答待ち（pending）も現れていないときだけ送る。`blocked` には権限確認や質問の待ちも含まれ、待つ間に別のクライアントが発言していれば、その待ちを拒否してしまうため。会話を読めないときも送らない。ダイアログの確認に Enter は送らない。hwc の確認を通った切り替えだけを、hook が許可する（[Claude](claude-integration.md)）
- スペースの最後のペインは `pane.close` しない。エージェントがいれば終了だけを要求してシェルとペインを残し、シェルだけのペインは閉じさせない
- エージェントの終了は `agent.prompt` で `/quit` を送る。`pane.process_info` で、シェルがエージェントを前景ジョブとして待っていると確かめたときだけ送る。Ctrl+D は送らない。応答は、エージェントが状態から消えたことを確かめてから成功で返す。再送しても消えなければ `agent_exit_unconfirmed`（504）で失敗として返す。上記の再送の Esc 以外へはフォールバックせず、`pane.close`・シグナルも使わない
- 承認・信頼確認・質問の判定は、同じ判定の中で `pane.read` の `detection` を 1 回だけ読んで使う。別の要求や別の時点の画面は使い回さない。送信直前の判定と、確認への回答の直前の照合は、それぞれ読み直す
- 確認中のペインへの通常入力は `confirmation_pending` で拒否し、停止は `working` と `blocked` の間だけ画面を読んで拒否する（それ以外の状態ではキーを送らないので、何もせず成功を返す）。確認への回答に通常入力の経路を使わせない
- 承認（permission prompt）は、画面から承認画面と確かめられたものだけを Web から送る。送るのは 1 回だけの承認（Enter）と取り消し（Esc）に限り、「常に許可」や settings への保存は端末で行う。画面を読めない承認と、ほかの CLI の承認は今までどおり端末で行う。同じ承認の再判定で画面が折り返しなどにより変わり、同じ描画と確かめられないときは、古い id では答えさせず端末へ倒す
- 待ちの間に TUI のダイアログが入力を受け取るエージェントは、hwc の入力欄と過去発言の編集を閉じる。Claude の `blocked` は画面だけを制限し、pi の `ask_user` の待ちは BFF でも通常入力と編集を 409 で拒否する。Antigravity の `ask_question` は、ダイアログが画面にある間、通常入力を BFF が `confirmation_pending` で拒否する。Herdr が `blocked` にしないページがあり、そこで本文の Enter がダイアログを空の答えで確定させるため。入力欄はカードが出ている間閉じる
- 送る文字列にコマンドを組み立てる場合（[pi](pi-integration.md) の `/hwc-rewind`、Claude への回答の本文、Claude の `/model` と `/effort`）は、埋め込む値の形を BFF が検証し、改行や先頭の記号でコマンドを注入できないようにする

## Consequences

- TUI 固有の操作（ピッカー、`/tree`、承認の「常に許可」、信頼確認の既定以外の選択肢）は端末で行う
- 終了は、エージェントが消えるまで応答が返らない。`working` のまま残った終了は失敗として返るが、`/quit` が待ち行列に残っていれば、あとから終わることがある
- OpenCode のコマンド確定は候補メニューの描画を固定時間だけ待つ。TUI の描画が遅い環境ではメニューが開いたまま残り得る。そのときは端末で Enter を押す
- Antigravity と OpenCode の `/new` の待ちは BFF の再起動で失われる。CLI がコマンドを無視した場合、次の入力から最大 60 秒は空の会話が出る
- 画面の文言や選択記号が変わると、信頼確認と承認には答えられなくなり、端末表示へ戻る。推測では送らない
- 承認カードを出している間に端末幅を変えると、折り返しが変わり、その承認は端末表示に戻る。端末で答える
- 読み取りと送信の間に Herdr 本体で同時に操作されると競合し得る。直前の再照合と二重送信の抑止で窓を狭めるだけで、無くせない
- 新しいキーや送り方を足すときは、この ADR を書き換える

## Alternatives

- **汎用のキー入力（矢印・Tab・Enter を送るパッド）**: ピッカーを閉じる保証が無く、TUI の状態を読めないまま誤った選択を確定し得る。スマホに矢印も無い
- **終了のたびに、先に Esc を送る**: 通る画面では不要で、エージェントごとの Esc の意味を確かめていない。画面に塞がれて消えなかったときだけ送る
- **`/` で始まる文字列を hwc がコマンドとみなす**: pi は未知の `/...` を本文としてモデルへ渡し、`!` で始まる bash も取りこぼす。TUI がどう解釈したかは `agent_status` で見る
- **起動時に信頼確認を省く引数（pi の `--approve` など）を渡す**: 無言で信頼することになり、利用者の判断が GUI にも CLI の保存済み判断にも残らない
