import { useCallback, useState } from "preact/hooks";

// 閉じるアニメーションの間だけ、閉じた要素を残す。open を false にした側が onExited まで描画し、
// CSS が無い（動きを減らす設定の）環境では onExited がその場で返る。
export function usePresence(open: boolean): { present: boolean; exited: () => void } {
  const [present, setPresent] = useState(open);
  const exited = useCallback(() => setPresent(false), []);
  // 開いた回に立てておかないと、閉じた回の描画で present が false のままになり、退出アニメを待たず
  // 要素が外れる。effect に移すと 1 描画遅れて、閉じた回の描画が先に走る。
  if (open && !present) setPresent(true);
  return { present: present || open, exited };
}
