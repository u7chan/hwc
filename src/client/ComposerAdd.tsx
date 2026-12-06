import type { ComponentChild } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import {
  formatMegaBytes,
  MAX_ATTACHMENTS,
  MAX_FILE_ATTACHMENT_BYTES,
  MAX_IMAGE_ATTACHMENT_BYTES,
} from "../shared/attachments";
import {
  CollapseIcon,
  FileIcon,
  NewSessionIcon,
  PlusIcon,
  RepoIcon,
  SettingsIcon,
  SplitIcon,
  TemplateIcon,
} from "./icons";
import { Menu } from "./Menu";

export const ADD_MENU_ID = "hwc-add-menu";

export type ComposerCommand = {
  label: string;
  available: boolean;
  hint: string;
  run: () => void;
};

export type ComposerCommands = {
  // 持たないコマンドは null。agy のように /new だけを持つ agent では、その項目だけを消す。
  newSession: ComposerCommand | null;
  compact: ComposerCommand | null;
  // 実行中の Claude のモデルと effort を切り替える。Claude だけが持つ。
  modelSwitch: ComposerCommand | null;
};

type ComposerAddProps = {
  full: boolean;
  // コマンドを持たない agent では null。定型文・画像・プロジェクトだけの + メニューになる。
  commands: ComposerCommands | null;
  // 新しいペインの別のエージェントへ会話を引き継ぐ。会話ビューの無いペインでは null。
  // コマンドの有無とは別に決まる項目なので commands とは分ける。
  handoff: ComposerCommand | null;
  // 読めていないときは null。押せる側に倒し、ダイアログが読み直して失敗を出す。
  templateCount: number | null;
  // 定型文を引用できない理由。件数以外の理由（圧縮の指示中）を 1 つだけ出す。
  templateBlock: string | null;
  onFiles: (files: File[]) => void;
  onProjects: () => void;
  onTemplates: () => void;
};

// 入力欄の下から、本文に足すものと会話への操作を選ぶ。画像は既存のアップロード経路へ流し、
// プロジェクトは選んだディレクトリを本文へ入れる。会話コマンドは実行だけを親へ渡し、
// 下書き・添付・引用は残す。
export function ComposerAdd(props: ComposerAddProps) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // 分割セルの数だけ + が並ぶので、メニューの id は入力欄ごとに分ける。
  const menuId = `${ADD_MENU_ID}-${useId()}`;

  const close = () => setOpen(false);

  const templatesFull = props.templateCount === 0;
  const templateHint = templatesFull
    ? "設定で登録できます"
    : (props.templateBlock ?? "設定で登録した文から選ぶ");

  const commands = props.commands;
  const hasCommands =
    commands !== null &&
    (commands.newSession !== null || commands.compact !== null || commands.modelSwitch !== null);

  const command = (item: ComposerCommand, icon: ComponentChild) => (
    <button
      type="button"
      role="menuitem"
      class="hwc-menu-item hwc-add-item"
      disabled={!item.available}
      onClick={() => {
        close();
        item.run();
      }}
    >
      {icon}
      <span class="hwc-add-item-text">
        <span>{item.label}</span>
        <span class="hwc-add-item-hint">{item.hint}</span>
      </span>
    </button>
  );

  return (
    <>
      <button
        ref={setTrigger}
        type="button"
        class="hwc-add"
        aria-label="入力欄の操作"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((current) => !current)}
      >
        <PlusIcon size={20} />
      </button>{" "}
      <input
        ref={file}
        class="hwc-visually-hidden"
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          // 同じファイルをもう一度選べるよう、値を戻してから渡す。
          event.currentTarget.value = "";
          if (files.length > 0) props.onFiles(files);
        }}
      />
      {trigger === null ? null : (
        <Menu
          id={menuId}
          label="入力欄の操作"
          trigger={trigger}
          side="above"
          align="start"
          open={open}
          onClose={close}
        >
          {commands === null ? null : (
            <>
              {commands.newSession === null
                ? null
                : command(commands.newSession, <NewSessionIcon size={18} />)}
              {commands.compact === null
                ? null
                : command(commands.compact, <CollapseIcon size={18} />)}
              {commands.modelSwitch === null
                ? null
                : command(commands.modelSwitch, <SettingsIcon size={18} />)}
            </>
          )}
          {props.handoff === null ? null : command(props.handoff, <SplitIcon size={18} />)}
          {hasCommands || props.handoff !== null ? <hr class="hwc-menu-separator" /> : null}
          <button
            type="button"
            role="menuitem"
            class="hwc-menu-item hwc-add-item"
            disabled={templatesFull || props.templateBlock !== null}
            onClick={() => {
              close();
              props.onTemplates();
            }}
          >
            <TemplateIcon size={18} />
            <span class="hwc-add-item-text">
              <span>定型文を引用</span>
              <span class="hwc-add-item-hint">{templateHint}</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="hwc-menu-item hwc-add-item"
            disabled={props.full}
            onClick={() => {
              close();
              file.current?.click();
            }}
          >
            <FileIcon size={18} />
            <span class="hwc-add-item-text">
              <span>ファイルを追加</span>
              <span class="hwc-add-item-hint">
                {props.full
                  ? `${MAX_ATTACHMENTS} 件まで添付済み`
                  : `画像 ${formatMegaBytes(MAX_IMAGE_ATTACHMENT_BYTES)} / ファイル ${formatMegaBytes(MAX_FILE_ATTACHMENT_BYTES)}`}
              </span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="hwc-menu-item hwc-add-item"
            onClick={() => {
              close();
              props.onProjects();
            }}
          >
            <RepoIcon size={18} />
            <span class="hwc-add-item-text">
              <span>プロジェクトを選ぶ</span>
              <span class="hwc-add-item-hint">このディレクトリ配下から探す</span>
            </span>
          </button>
        </Menu>
      )}
    </>
  );
}
