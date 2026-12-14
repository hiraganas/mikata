import { CircleCheck, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Toggle } from "../../form/Toggle";

/**
 * 「アプリをサーバーに追加」を押したあと、Bot が入ったかをサーバーに確かめ直してもらう間隔と、続ける時間。
 * 追加は Discord の画面で行うので、終わったことがこの画面には届かないため。
 * サーバーも短い間に何度も Discord に確かめないようにしている（apps/worker の roomConfig.ts）
 */
const BOT_RECHECK_INTERVAL_MS = 5 * 1000;
const BOT_RECHECK_DURATION_MS = 3 * 60 * 1000;

type DiscordSettingsProps = {
  postToChannel: boolean;
  botInGuild: boolean | null;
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
 * オンのときは、Bot（このアプリ）がサーバーに入っているかを出し、入っていなければ追加のボタンを出す
 */
export function DiscordSettings({
  postToChannel,
  botInGuild,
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
        {!isHost && <span className="count">（ホストが選択）</span>}
      </h2>
      <div className="setting-row">
        <span id="channel-post-label" className="setting-label">
          チャットに写真とコメントを残す
        </span>
        <Toggle
          checked={postToChannel}
          labelledBy="channel-post-label"
          disabled={!isHost}
          onChange={onChangePostToChannel}
        />
      </div>
      <p className="hint">
        オンにすると、ふりかえりに進んだときに、全部の写真とコメントと、それを 1
        枚にまとめた画像を VC
        のチャットに送ります。チャンネルが見える人は、ゲームのあとも見られます。
      </p>
      {postToChannel && (
        <BotStatus
          botInGuild={botInGuild}
          onAddBot={onAddBot}
          onCheckBot={onCheckBot}
        />
      )}
    </section>
  );
}

type BotStatusProps = {
  botInGuild: boolean | null;
  onAddBot: () => void;
  onCheckBot: () => void;
};

/**
 * Bot（このアプリ）がサーバーに入っているか。入っていなければ、追加する Discord の画面を開くボタンを出す。
 * 追加が終わったことはこの画面に届かないので、押してからしばらくと、画面に戻ってきたときに、確かめ直してもらう。
 * 確かめられていないとき（null）は何も出さない
 */
function BotStatus({ botInGuild, onAddBot, onCheckBot }: BotStatusProps) {
  // 追加のボタンを押してから、確かめ直しを続ける期限
  const [recheckUntil, setRecheckUntil] = useState(0);
  const missing = botInGuild === false;
  const onCheckBotRef = useRef(onCheckBot);
  useEffect(() => {
    onCheckBotRef.current = onCheckBot;
  });

  // 追加の画面から戻ってきたとき（画面が前に出たとき）に確かめ直す
  useEffect(() => {
    if (!missing) return;
    const check = () => {
      if (document.visibilityState === "visible") onCheckBotRef.current();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [missing]);

  // 追加のボタンを押してからしばらくは、一定の間隔で確かめ直す
  useEffect(() => {
    if (!missing || recheckUntil === 0) return;
    const timer = window.setInterval(() => {
      if (Date.now() > recheckUntil) {
        window.clearInterval(timer);
        return;
      }
      onCheckBotRef.current();
    }, BOT_RECHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [missing, recheckUntil]);

  if (botInGuild === true) {
    return (
      <p className="bot-status">
        <CircleCheck size={18} className="bot-status-icon" aria-hidden="true" />
        既にアプリがサーバーに追加されています
      </p>
    );
  }
  if (!missing) return null;
  return (
    <div className="bot-add">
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
      <p className="hint">
        アプリがサーバーに追加されていないので、まだチャットに送れません。追加できるのは、サーバーを管理する権限がある人です。
      </p>
    </div>
  );
}
