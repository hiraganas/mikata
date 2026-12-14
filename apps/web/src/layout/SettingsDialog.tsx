import { Settings } from "lucide-react";
import { useState } from "react";
import { IN_DISCORD } from "../discord";
import { SettingRow } from "../form/SettingRow";
import { updateSettings, useSettings } from "../settings";
import { Modal } from "./Modal";
import "./ExitButton.css";
import "./SettingsDialog.css";

type DialogProps = {
  open: boolean;
  onClose: () => void;
};

/**
 * 「設定」のポップアップ。トップ画面の「設定」と、ヘッダーの歯車（SettingsButton）から開く。
 * トグルを切り替えると、すぐに反映して保存する（「保存」のボタンは置かない）
 */
export function SettingsDialog({ open, onClose }: DialogProps) {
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
    </Modal>
  );
}

/** ヘッダーの右端に置く歯車のボタン（待機画面とゲーム中。ゲーム中は「メンバー」の右）。押すと「設定」のポップアップを出す */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="exit-button"
        aria-label="設定"
        title="設定"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Settings size={22} aria-hidden="true" />
      </button>
      <SettingsDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}
