import { useEffect, useState } from "preact/hooks";
import type { AgentInstalls } from "../../shared/agents";
import type { LaunchDefaults } from "../../shared/launch-defaults";
import {
  fetchNotifications,
  fetchRestartSettings,
  fetchTemplates,
  readAgentInstalls,
  readLaunchDefaults,
} from "../requests/settings";

export type SettingsSummary = {
  templates: number | null;
  notifications: boolean | null;
  restart: boolean | null;
  launchDefaults: LaunchDefaults | null;
  installs: AgentInstalls | null;
};

const LOADING: SettingsSummary = {
  templates: null,
  notifications: null,
  restart: null,
  launchDefaults: null,
  installs: null,
};

// 一覧の行に出す現在値だけを読む。保存は各画面が持つので、ここでは値を写さない。
// 詳細で保存したら refreshKey を進め、写しではなく BFF から引き直す。
export function useSettingsSummary(refreshKey: number): SettingsSummary {
  const [summary, setSummary] = useState<SettingsSummary>(LOADING);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const apply = (patch: Partial<SettingsSummary>) => {
      if (!signal.aborted) setSummary((current) => ({ ...current, ...patch }));
    };

    // 読めなかった値は消す。古い値を残すと、詳細で変えたあとに食い違ったままになる。
    fetchTemplates(signal).then(
      (templates) => apply({ templates: templates === null ? null : templates.length }),
      () => apply({ templates: null }),
    );
    fetchNotifications(signal).then(
      (view) => apply({ notifications: view.enabled }),
      () => apply({ notifications: null }),
    );
    fetchRestartSettings(signal).then(
      (view) => apply({ restart: view.command !== null }),
      () => apply({ restart: null }),
    );
    void readLaunchDefaults(signal).then((launchDefaults) => apply({ launchDefaults }));
    // CLI は後から入る。カテゴリを開くたびの引き直しで、入れた直後の一覧も追従する。引き直す間は
    // 前回の値を残す（ほかの値と同じ。消すと、広い画面でカテゴリを移るたびに行が一瞬有効に戻る）。
    void readAgentInstalls(signal).then((installs) => apply({ installs }));

    return () => controller.abort();
  }, [refreshKey]);

  return summary;
}
