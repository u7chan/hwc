import { readLaunchModel } from "../requests/chat";
import type { AgentInfo } from "../chat";
import { useModelInfo } from "./use-model-info";

// 起動の指定。会話がまだ読めない間のモデルの補いと、承認を自動レビューに任せたかの表示に
// 使う（docs/adr/agent-launch.md）。Claude は最初のメッセージまで transcript を作らず、
// その間はチャットではなく端末出力になる。指定の無いペインでは取得がすぐ null で返る。
export function useLaunchModel(paneId: string, enabled: boolean): AgentInfo | null {
  return useModelInfo(readLaunchModel, paneId, enabled).info;
}
