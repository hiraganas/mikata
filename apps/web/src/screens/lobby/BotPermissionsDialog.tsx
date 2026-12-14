import type { DiscordBotPermissions } from "@repo/shared";
import { lacksBotPermission } from "@repo/shared";
import { Check, Minus, X } from "lucide-react";
import { Modal } from "../../layout/Modal";
import "./BotPermissionsDialog.css";

/** 権限の名前。Discord の、Bot を追加する画面での呼び方と並びに合わせる */
const PERMISSIONS: readonly {
  key: keyof DiscordBotPermissions;
  label: string;
}[] = [
  { key: "viewChannel", label: "チャンネルを見る" },
  { key: "connect", label: "接続" },
  { key: "sendMessages", label: "メッセージを送信" },
  { key: "embedLinks", label: "埋め込みリンク" },
  { key: "attachFiles", label: "ファイルを添付" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  permissions: DiscordBotPermissions | null;
};

/**
 * Bot（このアプリ）が、チャットに送るのに要る権限を持っているかを、1 つずつ出すポップアップ。
 * 「接続」は、Bot を追加するときに求めている権限ではないので、足りないときだけ出す
 */
export function BotPermissionsDialog({ open, onClose, permissions }: Props) {
  return (
    <Modal open={open} onClose={onClose} title="アプリの権限">
      <p className="hint bot-permissions-lead">
        チャットに写真とコメントを送るための権限です。
      </p>
      <ul className="bot-permissions">
        {PERMISSIONS.map(({ key, label }) => {
          const granted = permissions?.[key] ?? null;
          if (key === "connect" && granted !== false) return null;
          return (
            <li key={key} className="bot-permission">
              {granted === null ? (
                <Minus size={20} aria-hidden="true" />
              ) : granted ? (
                <Check size={20} className="granted" aria-hidden="true" />
              ) : (
                <X size={20} className="denied" aria-hidden="true" />
              )}
              <span className="bot-permission-name">{label}</span>
              <span className={granted === false ? "denied" : undefined}>
                {granted === null
                  ? "確認できません"
                  : granted
                    ? "あり"
                    : "なし"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="hint bot-permissions-note">
        {lacksBotPermission(permissions)
          ? "Discord のチャンネルの設定か、サーバーのロールの設定で、アプリに足りない権限を許可してください。変えられるのは、チャンネルやロールを管理する権限がある人です。"
          : "必要な権限がそろっています。"}
      </p>
    </Modal>
  );
}
