# 0.0.0.0 で待ち受け、LAN への到達範囲はホストのファイアウォールで限る

- Status: Accepted

## Context

主な利用端末はスマホ（iOS Chrome）で、同じ LAN 内のブラウザから操作する。WSL2 は NAT モードのため、WSL 内で `0.0.0.0` にバインドするだけでは LAN から届かず、ホスト側のポート転送が到達性を作る。

## Decision

`0.0.0.0:30000` で待ち受ける。認証は PIN（[認証](authentication.md)）。MCP の入口は、設定のスイッチを有効にしている間、PIN の外にある（[MCP](mcp-server.md)）。到達範囲はホストのファイアウォール規則で LAN に限定する。ポートは `PORT` で上書きできる。

## Consequences

- PIN を通った LAN 内の端末は Herdr のペインを操作でき、配信するファイル（[ファイルの配信](file-serving.md)）と保存した設定（[Discord 通知](discord-notification.md)の Webhook URL など）にも届く。PIN は総当たりを遅らせるだけで、防ぎ切れない
- ファイアウォール規則が任意の送信元を許可している間は、信頼できないネットワークからも到達し得る
- スイッチを有効にしている間は、LAN 内の端末が PIN なしで MCP の入口に届き、`delegate` と `delegate_reply` で別ペインのエージェントへ入力を送れ、`launch_agent` で新しいタブとエージェントを起動でき、`list_roles` で委譲ロールの名前と使いどころを読める（[MCP](mcp-server.md)）
- loopback に戻すとスマホから接続できなくなる
- LAN の外からアクセスする場合は、必ず VPN を経由する
- 平文 HTTP なので secure context ではない。`crypto.randomUUID()` などの secure context 限定の API は使えない

## Revisit

ホストのファイアウォール規則を LAN 限定に変更したとき。
