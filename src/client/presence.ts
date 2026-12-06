import { useCallback, useState } from "preact/hooks";

// 閉じるアニメーションの間だけ、閉じた要素を残す。open を false にした側が onExited まで描画し、
// CSS が無い（動きを減らす設定の）環境では onExited がその場で返る。
export function usePresence(open: boolean): { present: boolean; exited: () => void } {
  const [present, setPresent] = useState(open);
  const exited = useCallback(() => setPresent(false), []);
  // 描画中の更新は、開いた回の描画でシートを外さないために要る。
  if (open && !present) setPresent(true);
  return { present: present || open, exited };
}
