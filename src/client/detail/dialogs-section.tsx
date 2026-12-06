import { createPortal } from "preact";
import type { AgentInfo } from "../chat";
import { ModelSwitchDialog } from "../ModelSwitchDialog";
import { NewSessionConfirm } from "../NewSessionConfirm";
import type { Composer } from "../pane/use-composer";
import { ProjectDialog } from "../ProjectDialog";
import { TemplateDialog } from "../TemplateDialog";

// 見出しのメニューから開くダイアログ。会話の上に重ねるものは App の直下へ出す。
export function DialogsSection(props: {
  paneId: string;
  composer: Composer;
  // モデル切替に出す、今のモデルと effort。
  info: AgentInfo | null;
  // 切り替えたあと、会話を読み直す。
  onSwitched: () => void;
  switchOpen: boolean;
  closeSwitch: () => void;
  // 新規セッションの確認を開けるか。
  newSessionAvailable: boolean;
  confirmNewSession: () => void;
  cancelNewSession: () => void;
}) {
  const { composer } = props;
  const layer = () => document.querySelector(".hwc-app") ?? document.body;
  return (
    <>
      {composer.projectDialog === null ? null : (
        <ProjectDialog
          paneId={props.paneId}
          open={composer.projectDialog.open}
          onClose={composer.closeProjects}
          onExited={composer.projectsExited}
          onPick={composer.pickProject}
        />
      )}
      {composer.templateDialog === null ? null : (
        <TemplateDialog
          open={composer.templateDialog.open}
          onClose={composer.closeTemplates}
          onExited={composer.templatesExited}
          onPick={composer.pickTemplate}
        />
      )}
      {props.switchOpen
        ? createPortal(
            <ModelSwitchDialog
              paneId={props.paneId}
              current={props.info}
              onSwitched={props.onSwitched}
              onClose={props.closeSwitch}
            />,
            layer(),
          )
        : null}
      {composer.confirmNew
        ? createPortal(
            <NewSessionConfirm
              paneId={props.paneId}
              available={props.newSessionAvailable}
              onConfirm={props.confirmNewSession}
              onCancel={props.cancelNewSession}
            />,
            layer(),
          )
        : null}
    </>
  );
}
