import { assetUrls } from "../bundle";

// いま配られている HTML が指す JS・CSS。HTML は JSON ではなく `hc` の対象外なので素の fetch で
// 読む。`no-cache` で、ブラウザに残った古い HTML ではなく BFF の今の HTML を確かめる（304 で済む）。
export async function fetchServedAssets(signal?: AbortSignal): Promise<string[]> {
  const response = await fetch("/", { cache: "no-cache", signal });
  if (!response.ok) throw new Error(`bundle: ${response.status}`);
  const html = new DOMParser().parseFromString(await response.text(), "text/html");
  return assetUrls(html);
}
