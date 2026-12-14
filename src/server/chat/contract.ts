import type { DelegateInfo } from "../../shared/delegate-message";
import type { LaunchNotice } from "../../shared/launch-notice";
import type { ChatLinkKind, MessageFileKind } from "../../shared/message-files";
import type { PaneActivity } from "../../shared/activity";
import type { AgentModel } from "../../shared/agents";
import type { AnswerRequest } from "../../shared/answer";

// ファイルを指す名前（name と outsideFile）は、このファイルのどの型でも絶対パスにしない。
export type ChatFile = {
  // 配信の根（ワークスペースのチェックアウト、またはプレビュー用の追加根）からの相対パス。
  name: string;
  // mtime とサイズ。URL のキャッシュ破棄に使う。
  version: string;
  // image はサムネイル、html はプレビュー。
  kind: MessageFileKind;
  // 配信の根の番号。0 はチェックアウト、1 は /tmp、2 以上は HWC_PREVIEW_ROOTS の順。
  root: number;
  // 根の表示用のラベル（例: `/tmp`、追加根の basename）。パスではない。
  // チェックアウトは既定なので持たない。
  rootLabel?: string;
  // 本文の画像記法の destination として一致した表記。この位置に描くための照合キーで、
  // 配信 URL には使わない。裸のパスだけで拾った画像は持たない。
  imageRefs?: string[];
};

// 本文に書かれた相対パスのリンク 1 件。href は本文の destination の表記そのもので、配信 URL
// ではない。この表記と一致したリンクだけをクライアントがリンクにする。
export type ChatLink = {
  href: string;
  // ChatFile.name と同じ。
  name: string;
  version: string;
  // html と image はチップと同じで、text は生の中身を新しいタブで開く。
  kind: ChatLinkKind;
  root: number;
  rootLabel?: string;
  // 本文が指した行（1 始まり）。実名では引けず、行の指定を外して引いたときだけ持つ。
  line?: number;
};

// ユーザーが送った添付 1 件。name は保存名。
// size は保存済みファイルのバイト数で、チップの表示にだけ使う。会話を読む側はファイルの
// 実在を知らないので null を置き、BFF が状態ディレクトリを見て埋める。
export type ChatAttachment = { name: string; size: number | null };

export type ChatMessage = {
  id: string;
  // error はターンが失敗した記録。本文はプロバイダや CLI が返した失敗の文言で、
  // エージェントの発話ではない。task は背景タスクの完了通知で、本文はその要約。
  // shell は `!` で打ったシェルの入力と出力。どちらも CLI が user の行として書くが、
  // 利用者の発話ではない。launch は hwc の MCP でエージェントを起動した結果で、text は空。
  role: "user" | "agent" | "error" | "task" | "shell" | "launch";
  text: string;
  at: number;
  // CLI が書いた文字列のまま持つ（completed / failed / stopped など）。
  taskStatus?: string;
  // task の要約のほかに通知が運んだ本文（Monitor が拾った行や CLI の注記）。
  taskDetail?: string;
  // shell の入力（text はコマンド）か出力（text は stdout）か。
  shellKind?: "input" | "output";
  // shell の出力の stderr。出力が無いときは持たない。
  shellStderr?: string;
  // 同一文言の失敗が連続したときの試行回数。1 のときは持たない。
  count?: number;
  // 別のペインのエージェントから hwc の MCP で届いた依頼と返却。role は user のまま（ターンの
  // 始まりとして数える）で、text は固定の注記の行を除いた本文。
  delegate?: DelegateInfo;
  launch?: LaunchNotice;
  // ペイン配下のファイル名だけを持つ。
  attachments?: ChatAttachment[];
  // エージェントの本文が指していたファイル。ユーザーの添付とは別の一覧。
  files?: ChatFile[];
  // 本文の相対パスのリンクとして書かれたファイル。files とは別に持ち、描画中のリンクと
  // destination の表記で照合する。
  links?: ChatLink[];
  // 本文が指していたが、配信の根（チェックアウトと追加根）の外にあったファイル名。
  // プレビューできないことを 1 行で伝えるためだけに持つ。
  outsideFile?: string;
  // ask_user（pi）と AskUserQuestion（Claude）の回答から作った表示用の Q&A。会話の実体ではないので編集しない。
  synthetic?: true;
  // mypi の pending 質問 id。回答直後の控えと同じ質問かを照合するためにだけ使う。
  askId?: string;
  // 合成した質問にだけ載せる。選択済み・推奨の表示に使う。
  askOptions?: ChatAskOption[];
  // 合成した回答が選択肢か自由入力か。回答バブルの種別表示に使う。
  answerKind?: "option" | "text";
};

export type ChatAskOption = {
  label: string;
  recommended: boolean;
  selected: boolean;
};

export type ChatContext = {
  tokens: number | null;
  window: number | null;
};

export type ChatUsage = {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
};

// エージェントが呼んだツール 1 件。規則は docs/adr/chat-tool-calls.md。
// 承認の判断（誰が何を理由に許可したか）は CLI の履歴に残らないので持たない。
export type ChatExecution = {
  id: string;
  // CLI が履歴に書いた名前のまま。Codex の commandExecution は "command"。
  tool: string;
  // 引数の 1 行要約。本文や差分を運ぶ欄は入れない。表示用で、送るキーや再実行には使わない。
  summary: string;
  // Codex だけが持つ。
  cwd: string | null;
  // CLI が書いた文字列のまま（completed / failed / declined / inProgress など）。
  status: string;
  exitCode: number | null;
  at: number;
  // この実行が、会話の並びでどのメッセージの後に来るか。null は先頭。
  afterId: string | null;
};

export type ChatCompaction = {
  at: number;
  tokensBefore: number | null;
  summary: string;
  // messages のうち、この区切りより前にある件数。クライアントはこの位置に 1 行を挿む。
  // opencode は compaction 以降の会話しか返さないため常に 0 になる。
  index: number;
};

// 人間の応答を待っている選択肢 1 問。文字列はモデルが書いたもので、長さと制御文字だけを
// BFF で正規化する。Markdown や HTML としては解釈しない。
export type ChatPendingQuestion = {
  question: string;
  header: string | null;
  multiSelect: boolean;
  options: { label: string; description: string | null }[];
};

// transcript の active branch の末尾にある、tool_result を持たない assistant の tool_use。
// ツールが実行中の間も末尾は tool_use なので、これだけでは人間待ちと決められない。
// 人間待ちかどうかは Herdr の agent_status と重ねて判定する。
export type ChatPending =
  | {
      kind: "question";
      toolUseId: string;
      // ask_user は mypi の 1 問だけの質問。AskUserQuestion とは回答の経路が違う
      // （docs/adr/pi-integration.md）。
      tool: "ask_user";
      // 選択肢があっても自由入力を受け付ける。
      freeText: boolean;
      questions: ChatPendingQuestion[];
    }
  | {
      kind: "question";
      toolUseId: string;
      tool: "AskUserQuestion";
      questions: ChatPendingQuestion[];
    }
  | {
      kind: "question";
      // transcript にツールの呼び出し ID は無いので、ステップ番号から作る（`agy:<step_index>`）。
      toolUseId: string;
      // agy の ask_question。ダイアログをキーで操作して答える（docs/adr/antigravity-integration.md）。
      tool: "ask_question";
      questions: ChatPendingQuestion[];
    }
  | {
      kind: "question";
      // サービスが保留している form の id。
      toolUseId: string;
      // OpenCode の question。サービスの API で答える（docs/adr/opencode-integration.md）。
      tool: "question";
      // 全質問が自由入力を受け付けるときだけ true。質問ごとの可否はカードに出さない。
      freeText: boolean;
      questions: ChatPendingQuestion[];
    }
  | { kind: "tool"; toolUseId: string; tool: string; summary: string | null };

export type ChatSnapshot = {
  etag: string;
  messages: ChatMessage[];
  model: string | null;
  effort: string | null;
  truncated: boolean;
  context: ChatContext | null;
  usage?: ChatUsage;
  compaction: ChatCompaction | null;
  // ツール呼び出しの記録。出すエージェントだけが持つ。
  executions?: ChatExecution[];
  // 件数かバイト数の上限で、古い側の実行を落としたときだけ true。会話の truncated とは独立で、
  // 会話が全部残っていても立つ。
  executionsTruncated?: boolean;
  // 1 時間プロンプトキャッシュの期限（Unix ミリ秒）。transcript の完了応答から導いた目安で、
  // 次の要求がヒットする保証ではない。判断できないときは持たない。
  cacheExpiresAt?: number;
  // 応答待ちの tool_use。解決するか、末尾が tool_use でなくなると消える。
  pending?: ChatPending;
  // pi 拡張が hwc-capabilities を残したペインだけ true。他のエージェントは未設定。
  canRewind?: boolean;
  // 接続先へ向けて起動した Claude のセッション。モデルとエフォートの切り替えを出さない。
  endpointSession?: true;
  // セッションに最後に追記されたエントリの id。表示に無いエントリも葉になる。
  // 編集できるかの判定に使う。他のエージェントは未設定。
  leafId?: string;
};

// セッションで選ばれているモデル（提供元つき）と effort。
export type ChatSelection = { model: AgentModel; effort: string | null };

// BFF がペイン id から解決した会話の読み取り口。セッション id や path はクライアントへ渡さない。
export type SessionChatClient = {
  snapshot: (sessionId: string) => Promise<ChatSnapshot>;
  // 実行中の段階。transcript の進行行から導けるエージェントだけが持つ。
  activity?: (sessionId: string) => Promise<SessionActivity>;
  // 見つからなかった結果を覚える口が、送信で transcript ができた可能性を受けて記憶を
  // 捨てる。覚えない口（pi・opencode・codex）は持たない。
  forgetMissing?: (sessionId: string) => void;
  // `since`（ミリ秒）以降に、CLI のローカルコマンド（`/effort` など）が書いた結果の本文。
  // 会話の行にはならない記録なので、スナップショットとは別に読む。
  localCommandOutputs?: (sessionId: string, since: number) => Promise<string[]>;
  // いま選ばれているモデルと effort。スナップショットのモデルは提供元を持たないので、
  // effort の候補を引くモデルと、切り替えの要否は、ここから引く。
  selection?: (sessionId: string) => Promise<ChatSelection | null>;
  // サービスの API でセッションの effort を書き換える。TUI にキーを送らない。OpenCode だけが持つ。
  // 書く直前にセッションのモデルを読み、渡した model と違えば ChatModelChangedError で書かない。
  writeEffort?: (sessionId: string, model: AgentModel, effort: string) => Promise<void>;
  // 保留中の質問へ、サービスの API で答える。TUI にキーも本文も送らない。OpenCode だけが持つ。
  // 送る直前に質問を読み直し、toolUseId と回答が合うときだけ送る。サービスに届かなければ投げる。
  answerQuestion?: (sessionId: string, request: AnswerRequest) => Promise<QuestionReply>;
};

// not_waiting は、その質問がもう待ちではない（回答済み・取り消し・別の質問に替わった）。
export type QuestionReply = "answered" | "not_waiting" | "invalid_answer";

// 実行中の段階を導いた結果。claim はターンの範囲を決める BFF の状態が行うので、
// ここではどの prompt をターンの起点にしたかだけを返す（docs/adr/claude-integration.md）。
export type SessionActivity = {
  // ターンの起点にした prompt の uuid。起点が読めないときは null。
  prompt: string | null;
  activity: PaneActivity | null;
};
