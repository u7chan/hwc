import { readLaunchModel } from "../requests/chat";
import type { AgentInfo } from "../chat";
import { useModelInfo } from "./use-model-info";

// 会話がまだ読めない間の表示を、起動時の指定で補う（docs/adr/agent-launch.md）。Claude は最初の
// メッセージまで transcript を作らず、その間はチャットではなく端末出力になる。
// 指定の無いペインでは取得がすぐ null で返る。
export function useLaunchModel(paneId: string, enabled: boolean): AgentInfo | null {
  return useModelInfo(readLaunchModel, paneId, enabled).info;
}

// 起動の指定に含めた承認の自動レビュー。会話のモデルが載った後も、同じ起動の間は残る。
// 実際にどう判定されたかは CLI の履歴に残らないので、指定した事実だけを持つ。
export function useLaunchAutoReview(paneId: string, enabled: boolean): boolean {
  return useModelInfo(readLaunchModel, paneId, enabled).info?.autoReview === true;
}
