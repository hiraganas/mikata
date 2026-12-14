import { type DiscordBotPermissions, lacksBotPermission } from "@repo/shared";
import {
  CircleAlert,
  CircleCheck,
  CircleQuestionMark,
  Plus,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SettingRow } from "../../form/SettingRow";
import { BotPermissionsDialog } from "./BotPermissionsDialog";

/**
 * 「アプリをサーバーに追加」を押したあとと、「アプリの権限」のポップアップを開いているあいだに、
 * Bot の様子をサーバーに確かめ直してもらう間隔と、続ける時間。
 * 追加も権限の変更も Discord の画面で行うので、終わったことがこの画面には届かないため。
 * サーバーも短い間に何度も Discord に確かめないようにしている（apps/worker の roomConfig.ts）
 */
const BOT_RECHECK_INTERVAL_MS = 5 * 1000;
const BOT_RECHECK_DURATION_MS = 3 * 60 * 1000;

type DiscordSettingsProps = {
  postToChannel: boolean;
  botInGuild: boolean | null;
  botPermissions: DiscordBotPermissions | null;
  isHost: boolean;
  onChangePostToChannel: (enabled: boolean) => void;
  onAddBot: () => void;
  onCheckBot: () => void;
};

/**
 * Discord の部屋の設定（待機画面の、Web 版ではルーム ID を出す場所）。
 * 「チャットに写真とコメントを残す」は、結果に進んだときに、全部の写真とコメントと、それを 1 枚にまとめた画像を VC のチャットに送るか。
 * ホストだけが切り替えられ、ほかの人はいまの設定が見えるだけ。
 * 送った写真はチャットに残り、ゲームに参加していない人にも見えるので、そのことも出す。
 * オンのときは、Bot（このアプリ）がサーバーに入っているかと、権限が足りないことを出し、入っていなければ追加のボタンを出す
 */
export function DiscordSettings({
  postToChannel,
  botInGuild,
  botPermissions,
  isHost,
  onChangePostToChannel,
  onAddBot,
  onCheckBot,
}: DiscordSettingsProps) {
  return (
    <section
      className="card lobby-room lobby-discord"
      aria-labelledby="discord-settings-title"
    >
      <h2 id="discord-settings-title" className="card-title">
        Discord 設定{" "}
        {!isHost && <span className="count">（ホストが選びます）</span>}
      </h2>
      <SettingRow
        label="チャットに写真とコメントを残す"
        hint="オンにすると、ふりかえりに進んだときに、全部の写真とコメントと、それを 1 枚にまとめた画像を VC のチャットに送ります。チャンネルが見える人は、ゲームのあとも見られます。"
        checked={postToChannel}
        disabled={!isHost}
        onChange={onChangePostToChannel}
      />
      {postToChannel && (
        <BotStatus
          botInGuild={botInGuild}
          botPermissions={botPermissions}
          onAddBot={onAddBot}
          onCheckBot={onCheckBot}
        />
      )}
    </section>
  );
}

type BotStatusProps = {
  botInGuild: boolean | null;
  botPermissions: DiscordBotPermissions | null;
  onAddBot: () => void;
  onCheckBot: () => void;
};

/**
 * Bot（このアプリ）がサーバーに入っているか。入っていなければ、追加する Discord の画面を開くボタンを出す。
 * 入っていても、チャンネルに送る権限が足りなければ、そのことと、権限を 1 つずつ見られるポップアップのボタンを出す。
 * 追加や権限の変更が終わったことはこの画面に届かないので、追加のボタンを押してからしばらくと、ポップアップを開いているあいだと、
 * 画面に戻ってきたときに、確かめ直してもらう。
 * 確かめられていないとき（null）は何も出さない
 */
function BotStatus({
  botInGuild,
  botPermissions,
  onAddBot,
  onCheckBot,
}: BotStatusProps) {
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  // 確かめ直しを続ける期限（追加のボタンを押してから・ポップアップを開いてから）
  const [recheckUntil, setRecheckUntil] = useState(0);
  const missing = botInGuild === false;
  const lacking = botInGuild === true && lacksBotPermission(botPermissions);
  const onCheckBotRef = useRef(onCheckBot);
  useEffect(() => {
    onCheckBotRef.current = onCheckBot;
  });

  // Discord の画面から戻ってきたとき（画面が前に出たとき）に確かめ直す
  const needsCheck = missing || lacking;
  useEffect(() => {
    if (!needsCheck) return;
    const check = () => {
      if (document.visibilityState === "visible") onCheckBotRef.current();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [needsCheck]);

  // 追加のボタンを押してからしばらくと、ポップアップを開いているあいだは、一定の間隔で確かめ直す
  const polling = missing || permissionsOpen;
  useEffect(() => {
    if (!polling || recheckUntil === 0) return;
    const timer = window.setInterval(() => {
      if (Date.now() > recheckUntil) {
        window.clearInterval(timer);
        return;
      }
      onCheckBotRef.current();
    }, BOT_RECHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [polling, recheckUntil]);

  if (botInGuild === true) {
    return (
      <>
        {lacking ? (
          <div className="bot-status lacking">
            <CircleAlert
              size={18}
              className="bot-status-icon"
              aria-hidden="true"
            />
            メッセージを送信する権限がありません
            <button
              type="button"
              className="bot-status-help"
              aria-label="アプリの権限を見る"
              title="アプリの権限を見る"
              onClick={() => {
                setRecheckUntil(Date.now() + BOT_RECHECK_DURATION_MS);
                setPermissionsOpen(true);
                onCheckBot();
              }}
            >
              <CircleQuestionMark size={18} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <p className="bot-status">
            <CircleCheck
              size={18}
              className="bot-status-icon"
              aria-hidden="true"
            />
            既にアプリがサーバーに追加されています
          </p>
        )}
        {/* 開いているあいだに権限がそろっても、閉じずに、そろったことを出す */}
        <BotPermissionsDialog
          open={permissionsOpen}
          onClose={() => setPermissionsOpen(false)}
          permissions={botPermissions}
        />
      </>
    );
  }
  if (!missing) return null;
  return (
    <div className="bot-add">
      <p className="bot-status lacking">
        <CircleAlert size={18} className="bot-status-icon" aria-hidden="true" />
        アプリがサーバーに追加されていないため、この機能はまだ利用できません
      </p>
      <button
        type="button"
        className="btn small"
        onClick={() => {
          setRecheckUntil(Date.now() + BOT_RECHECK_DURATION_MS);
          onAddBot();
        }}
      >
        <Plus size={18} aria-hidden="true" />
        アプリをサーバーに追加
      </button>
    </div>
  );
}
