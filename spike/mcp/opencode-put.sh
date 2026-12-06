#!/usr/bin/env bash
# #598 の spike。OpenCode の常駐サービスへ、echo サーバーを実行時に足す・外す。
# 使い方: opencode-put.sh add|remove <作業ディレクトリ> [ペイン ID]
# サービスは設定ファイルを書かない。ディレクトリ単位で、同じディレクトリの複数ペインが共有する。
set -euo pipefail

action=${1:?add|remove}
dir=${2:?directory}
pane=${3:-}
state="${XDG_STATE_HOME:-$HOME/.local/state}/opencode/service.json"
url=$(jq -r .url "$state")
password=$(jq -r .password "$state")
target="$url/api/experimental/mcp/hwc?location%5Bdirectory%5D=$(jq -rn --arg d "$dir" '$d | @uri')"

case "$action" in
add)
  curl -fsS -u "opencode:$password" -X PUT -H 'content-type: application/json' "$target" \
    -d "$(jq -n --arg pane "$pane" '{config: {type: "remote", url: "http://127.0.0.1:31999/mcp", headers: {"X-Hwc-Pane": $pane}, codemode: false}}')" \
    -o /dev/null -w 'put=%{http_code}\n'
  ;;
remove)
  curl -fsS -u "opencode:$password" -X DELETE "$target" -o /dev/null -w 'delete=%{http_code}\n'
  ;;
esac
