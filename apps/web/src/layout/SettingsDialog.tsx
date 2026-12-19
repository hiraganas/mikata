import { CircleQuestionMark, Settings } from "lucide-react";
import { useState } from "react";
import { IN_DISCORD } from "../discord";
import { SettingRow } from "../form/SettingRow";
import { updateSettings, useSettings } from "../settings";
import { HowToPlay } from "./HowToPlay";
import { Modal } from "./Modal";
import "./ExitButton.css";
import "./SettingsDialog.css";

type DialogProps = {
  open: boolean;
  onClose: () => void;
  /**
   * 渡したときだけ、一番下に「遊び方」のボタンを出す（ヘッダーの歯車から開いたとき）。
   * トップ画面には「設定」のとなりに「遊び方」のボタンがあるので、渡さない
   */
  onOpenHowTo?: () => void;
};

/**
 * 「設定」のポップアップ。トップ画面の「設定」と、ヘッダーの歯車（SettingsButton）から開く。
 * トグルを切り替えると、すぐに反映して保存する（「保存」のボタンは置かない）
 */
export function SettingsDialog({ open, onClose, onOpenHowTo }: DialogProps) {
  const settings = useSettings();
  return (
    <Modal open={open} onClose={onClose} title="設定">
      <ul className="settings-list">
        {/* Discord の部屋にはルーム ID がないので、出さない */}
        {!IN_DISCORD && (
          <li>
            <SettingRow
              label="プライバシーモード"
              hint="配信や画面共有で見えないよう、ルーム ID を隠します。参加時に入力する ID も記号で表示します。"
              checked={settings.privacyMode}
              onChange={(privacyMode) => updateSettings({ privacyMode })}
            />
          </li>
        )}
        <li>
          <SettingRow
            label="高コントラストモード"
            hint="文字や枠の色を濃くして視認性を向上します。写真の色は変わりません。"
            checked={settings.highContrast}
            onChange={(highContrast) => updateSettings({ highContrast })}
          />
        </li>
      </ul>
      {onOpenHowTo && (
        <div className="menu-actions settings-how-to">
          <button
            type="button"
            className="btn ghost"
            aria-haspopup="dialog"
            onClick={onOpenHowTo}
          >
            <CircleQuestionMark size={18} aria-hidden="true" />
            遊び方
          </button>
        </div>
      )}
    </Modal>
  );
}

/**
 * ヘッダーの右端に置く歯車のボタン（待機画面とゲーム中。ゲーム中は「メンバー」の右）。押すと「設定」のポップアップを出す。
 * ゲームの途中でも遊び方を確かめられるよう、「設定」の一番下に「遊び方」を置く。
 * ヘッダーに「？」のボタンを足すと、スマホの幅では「メンバー」「設定」と並んで入りきらないため、ここに置く
 */
export function SettingsButton() {
  const [panel, setPanel] = useState<"settings" | "howTo" | null>(null);
  const close = () => setPanel(null);
  return (
    <>
      <button
        type="button"
        className="exit-button"
        aria-label="設定"
        title="設定"
        aria-haspopup="dialog"
        onClick={() => setPanel("settings")}
      >
        <Settings size={22} aria-hidden="true" />
      </button>
      <SettingsDialog
        open={panel === "settings"}
        onClose={close}
        onOpenHowTo={() => setPanel("howTo")}
      />
      <Modal open={panel === "howTo"} onClose={close} title="遊び方">
        {/* 開くたびに 1 ページ目から見せるため、閉じているあいだは出さない */}
        {panel === "howTo" && <HowToPlay />}
      </Modal>
    </>
  );
}
