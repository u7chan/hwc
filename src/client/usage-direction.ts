// 足元の Usage の数値を「使った量」と「残り」のどちらで読むかは端末ごとの好み。状態は使った量の
// ままで、向きは描画だけが変える。BFF の状態ではないので localStorage に置き、BFF には送らない
// （docs/adr/state-storage.md）。全プロバイダーに共通で、プロバイダーごとには持たない。

export type UsageDirection = "used" | "remaining";

export const USAGE_DIRECTIONS: readonly { id: UsageDirection; label: string }[] = [
  { id: "used", label: "使った量" },
  { id: "remaining", label: "残り" },
];

export const DEFAULT_USAGE_DIRECTION: UsageDirection = "used";
export const USAGE_DIRECTION_STORAGE_KEY = "hwc-usage-direction";

type StorageLike = { getItem: (key: string) => string | null };
type WritableStorage = StorageLike & { setItem: (key: string, value: string) => void };

// 壊れた値は既定へ倒す。設定の 1 項目なので、読めない値で足元の Usage を崩さない。
export function parseUsageDirection(value: string | null): UsageDirection {
  return USAGE_DIRECTIONS.find((option) => option.id === value)?.id ?? DEFAULT_USAGE_DIRECTION;
}

export function loadUsageDirection(storage: StorageLike | null): UsageDirection {
  try {
    return parseUsageDirection(storage ? storage.getItem(USAGE_DIRECTION_STORAGE_KEY) : null);
  } catch {
    // 保存領域が使えない環境では既定に戻す。
    return DEFAULT_USAGE_DIRECTION;
  }
}

export function saveUsageDirection(
  storage: WritableStorage | null,
  direction: UsageDirection,
): void {
  if (!storage) return;
  try {
    storage.setItem(USAGE_DIRECTION_STORAGE_KEY, direction);
  } catch {
    // 保存だけ諦める。
  }
}
