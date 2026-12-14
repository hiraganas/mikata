import {
  DEFAULT_PROMPT_STYLE,
  DISCORD_ROOM_CAPACITY,
  hasEnoughPlayers,
  MIN_PLAYERS,
  type Mode,
  type PlayerId,
  type PlayerName,
  PROMPT_MAX_LENGTH,
  type PromptStyle,
  ROOM_CAPACITY,
  type RoomState,
} from "@repo/shared";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Hourglass,
  Link,
  Share,
} from "lucide-react";
import waitingArt from "../assets/avatar-waiting.webp";
import { Avatar } from "../avatar/Avatar";
import { hostFirst, PlayerBadges } from "../avatar/PlayerBadges";
import { isOverLimit } from "../form/LimitedTextarea";
import { BuildInfo } from "../layout/BuildInfo";
import { Screen } from "../layout/Screen";
import { MODE_INFO, MODES, shiftMode } from "../modes";
import {
  formatRoomId,
  isDiscordRoom,
  ROOM_ID_MASK,
  type Room,
  roomUrl,
} from "../room";
import "./Lobby.css";
import { DiscordSettings } from "./lobby/DiscordSettings";
import { HostMenuButton } from "./lobby/HostMenuButton";
import { PromptStyleField } from "./lobby/PromptStyleField";
import { RenameButton } from "./lobby/RenameButton";
import { useCustomPromptDraft } from "./lobby/useCustomPromptDraft";

type Props = {
  room: Room;
  /** サーバーから届いた部屋の状態。つながるまでは null */
  roomState: RoomState | null;
  /** いまサーバーとつながっているか */
  connected: boolean;
  /** ルーム ID を隠しているか。隠していても、コピーと共有はできる */
  roomIdHidden: boolean;
  onChangeRoomIdHidden: (hidden: boolean) => void;
  /** 画面の下に、短いお知らせを出す（コピーしたときなど） */
  onNotify: (text: string) => void;
  onStart: () => void;
  /** 自分の名前を変える */
  onRename: (name: PlayerName) => void;
  /** ホストが、ほかの参加者にホストを譲る */
  onTransferHost: (playerId: PlayerId) => void;
  /** ホストが、ほかの参加者（か観戦者）を部屋から外す。ban なら、もう一度入れないようにする */
  onKick: (playerId: PlayerId, ban: boolean) => void;
  /** 観戦から参加に移る（部屋がいっぱいなら、参加を希望する） */
  onPlay: () => void;
  /** 参加から観戦に移る（参加を希望していたら、取り消す） */
  onWatch: () => void;
  /** ホストが、モードを選ぶ */
  onSetMode: (mode: Mode) => void;
  /** ホストが、お題の出し方を選ぶ */
  onSetPromptStyle: (style: PromptStyle) => void;
  /** ホストが、お題を書く（打つのが止まってから送る） */
  onSetCustomPrompt: (text: string) => void;
  /** Discord の部屋で、ホストが VC のチャットに送るかを選ぶ */
  onSetChannelPost: (enabled: boolean) => void;
  /** Discord の部屋で、Bot（このアプリ）をサーバーに追加する Discord の画面を開く */
  onAddDiscordBot: () => void;
  /** Discord の部屋で、Bot がサーバーに入ったかをサーバーに確かめ直してもらう */
  onCheckDiscordBot: () => void;
};

/**
 * Windows か。Windows では、待機画面の「共有」を「リンク」にして、押したら OS の共有メニューを出さずに URL をコピーする。
 * navigator.platform は非推奨だが主なブラウザで動くので使い、外れたときのために userAgent も見る
 */
const IS_WINDOWS =
  /^Win/.test(navigator.platform) || /Windows/.test(navigator.userAgent);

/**
 * モードの絵を置く場所。いまのモードはまん中、「次のモード」で出るものは右、「前のモード」で出るものは左。
 * 端のモードの次は反対の端のモードなので、押したボタンの向きと、絵の動く向きがいつもそろう
 */
const modeImagePosition = (m: Mode, current: Mode) =>
  m === current ? "current" : m === shiftMode(current, 1) ? "next" : "prev";

/**
 * 待機（lobby）。PC・横向きのタブレットでは左右 1:1 に分け、左にルーム ID とモード、右に参加者を出す。
 * 縦向きのタブレットとスマホでは、ルーム ID → モード → 参加者の順に縦に並べる。
 * Discord の部屋では、ルーム ID の代わりに「VC のチャットに送る」の切り替えを出す（送れない場所では出さない）
 */
export function Lobby({
  room,
  roomState,
  connected,
  roomIdHidden,
  onChangeRoomIdHidden,
  onNotify,
  onStart,
  onRename,
  onTransferHost,
  onKick,
  onSetMode,
  onSetPromptStyle,
  onSetCustomPrompt,
  onSetChannelPost,
  onAddDiscordBot,
  onCheckDiscordBot,
  onPlay,
  onWatch,
}: Props) {
  const discordRoom = isDiscordRoom(room);
  // モードとお題の出し方はサーバーが持ち、ホストが切り替えると全員の画面がそろって変わる
  const mode = roomState?.mode ?? "casual";
  const info = MODE_INFO[mode];
  const promptStyle = roomState?.promptStyle ?? "none";
  const members = hostFirst(roomState?.players ?? []);
  const isHost = members.some((m) => m.id === room.playerId && m.isHost);
  const capacity = discordRoom ? DISCORD_ROOM_CAPACITY : ROOM_CAPACITY;
  const watchers = roomState?.watchers ?? [];
  const watching = roomState?.watching ?? false;
  // 人数の数え方。鳥のアバターに合わせて「羽」で数える。Discord では Discord のアイコンを出すので「人」のまま
  const counter = discordRoom ? "人" : "羽";
  const full = members.length >= capacity;
  // 部屋がいっぱいで、自分が参加を希望して待っているか
  const waiting = watchers.some((w) => w.id === room.playerId && w.waiting);
  const slots = Array.from({ length: capacity }, (_, i) => members[i]);
  const customPrompt = useCustomPromptDraft(
    roomState?.customPrompt ?? null,
    isHost,
    onSetCustomPrompt,
  );
  // 「はじめる」を押せるかは、手元の文で決める（30 文字を超えた文はサーバーが受け付けず、古い文のまま始まってしまうため）
  // 押せない理由。人数（切断中の人も数える）が足りないときを先に出す
  const startProblem = !hasEnoughPlayers(members.length)
    ? `${MIN_PLAYERS} 人以上で始められます`
    : promptStyle !== "host"
      ? null
      : isOverLimit(customPrompt.text.trim(), PROMPT_MAX_LENGTH)
        ? `お題を ${PROMPT_MAX_LENGTH} 文字までにしてください`
        : customPrompt.text.trim() === ""
          ? "お題を入れてください"
          : null;

  /** name: お知らせに出す、コピーしたものの名前 */
  const copy = async (text: string, name: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${name}をコピーしました`);
    } catch {
      // ブラウザが許可しなかったときと、https でない画面で開いたとき（navigator.clipboard がない）
      onNotify(`${name}をコピーできませんでした`);
    }
  };

  /** 参加用の URL を、OS の共有メニューで送る。共有メニューがないブラウザ（PC の Firefox など）では、代わりにコピーする */
  const shareRoomUrl = async () => {
    const url = roomUrl(room.roomId, window.location.origin);
    // Windows では、OS の共有メニューを出さず、URL をコピーする（ボタンも「リンク」にしている）
    if (navigator.share && !IS_WINDOWS) {
      try {
        await navigator.share({ title: "ミカタ！", url });
        return;
      } catch (e) {
        // AbortError: 共有せずに閉じた。InvalidStateError: 共有メニューがもう開いている。どちらも何もしない
        const name = e instanceof DOMException ? e.name : "";
        if (name === "AbortError" || name === "InvalidStateError") return;
      }
    }
    await copy(url, "参加用の URL ");
  };

  return (
    <Screen
      actionsAlign="center"
      actions={
        <>
          {isHost ? (
            startProblem ? (
              // 押せない理由を、ボタンの中に出す（ボタンの高さを変えないため）
              <button type="button" className="btn start-button" disabled>
                {startProblem}
              </button>
            ) : (
              <button
                type="button"
                className="btn start-button"
                onClick={() => {
                  // 送っていないお題を先に送る。WebSocket は順番どおり届くので、サーバーは新しいお題で始める
                  customPrompt.flush();
                  onStart();
                }}
              >
                はじめる
              </button>
            )
          ) : (
            // ホストでない人の画面でも、同じ大きさにしてそろえる
            <button type="button" className="btn start-button" disabled>
              {roomState && members.length === 0
                ? "参加する人を待っています"
                : "ホストが始めるのを待っています"}
            </button>
          )}
          {/* Discord にはトップ画面がないので、バージョンは待機画面に出す */}
          {discordRoom && <BuildInfo />}
        </>
      }
    >
      <div
        className={
          !discordRoom
            ? "lobby"
            : roomState?.discord?.canPost
              ? "lobby discord-room"
              : "lobby no-room"
        }
      >
        {discordRoom ? (
          roomState?.discord?.canPost && (
            <DiscordSettings
              postToChannel={roomState.discord.postToChannel}
              botInGuild={roomState.discord.botInGuild}
              isHost={isHost}
              onChangePostToChannel={onSetChannelPost}
              onAddBot={onAddDiscordBot}
              onCheckBot={onCheckDiscordBot}
            />
          )
        ) : (
          <section className="card lobby-room" aria-labelledby="room-title">
            <h2 id="room-title" className="card-title room-title">
              ルーム ID
            </h2>
            <div className="room-code-row">
              {/* 目のアイコンは、コメントの虫眼鏡の切り替え（CommentCard）と同じく、いまの状態を表す */}
              <button
                type="button"
                className="room-code-button"
                aria-label={
                  roomIdHidden ? "ルーム ID を表示" : "ルーム ID を隠す"
                }
                title={roomIdHidden ? "ルーム ID を表示" : "ルーム ID を隠す"}
                onClick={() => onChangeRoomIdHidden(!roomIdHidden)}
              >
                {roomIdHidden ? (
                  <EyeOff size={20} aria-hidden="true" />
                ) : (
                  <Eye size={20} aria-hidden="true" />
                )}
                {roomIdHidden ? "非表示" : "表示"}
              </button>
              {roomIdHidden ? (
                <div className="room-code masked">
                  <span aria-hidden="true">{ROOM_ID_MASK}</span>
                  <span className="visually-hidden">非表示</span>
                </div>
              ) : (
                <div className="room-code">{formatRoomId(room.roomId)}</div>
              )}
              <button
                type="button"
                className="room-code-button"
                aria-label="ルーム ID をコピー"
                title="ルーム ID をコピー"
                onClick={() => copy(room.roomId, "ルーム ID ")}
              >
                <Copy size={20} aria-hidden="true" />
                コピー
              </button>
              <button
                type="button"
                className="room-code-button"
                aria-label={
                  IS_WINDOWS ? "参加用の URL をコピー" : "参加用の URL を共有"
                }
                title={
                  IS_WINDOWS ? "参加用の URL をコピー" : "参加用の URL を共有"
                }
                onClick={shareRoomUrl}
              >
                {IS_WINDOWS ? (
                  <Link size={20} aria-hidden="true" />
                ) : (
                  <Share size={20} aria-hidden="true" />
                )}
                {IS_WINDOWS ? "リンク" : "共有"}
              </button>
            </div>
          </section>
        )}

        <section className="card lobby-mode" aria-labelledby="mode-title">
          <h2 id="mode-title" className="card-title">
            モード{" "}
            {!isHost && <span className="count">（ホストが選びます）</span>}
          </h2>
          <div className="mode-switch">
            <button
              type="button"
              className="icon-button"
              aria-label="前のモード"
              disabled={!isHost}
              onClick={() => onSetMode(shiftMode(mode, -1))}
            >
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <div className="mode-current">
              {/* 名前を描いた絵（名前の文字は下に出すので、読み上げない）。切り替えたときに読み込みを待たないよう、3 枚とも置いておき、いまのモードだけを見せる。
                  切り替えると横に動く（Lobby.css）。部屋の状態が届いて、はじめのモードが決まったときは動かさないよう、key を変えて作り直す */}
              <div
                key={roomState ? "ready" : "loading"}
                className="mode-images"
                aria-hidden="true"
              >
                {MODES.map((m) => (
                  <img
                    key={m}
                    className={`mode-image ${modeImagePosition(m, mode)}`}
                    src={MODE_INFO[m].image}
                    width={800}
                    height={581}
                    alt=""
                    draggable={false}
                  />
                ))}
              </div>
              <div className="mode-name" aria-live="polite">
                {/* key を変えて、切り替えるたびにふわっと出し直す */}
                <span key={mode} className="mode-text">
                  {info.label}
                </span>
              </div>
              {/* いまのモードが何番目かを点で出す（いまのモードは黒い点）。名前は読み上げるので、点は読み上げない */}
              <div className="mode-dots" aria-hidden="true">
                {MODES.map((m) => (
                  <span
                    key={m}
                    className={`mode-dot${m === mode ? " current" : ""}`}
                  />
                ))}
              </div>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="次のモード"
              disabled={!isHost}
              onClick={() => onSetMode(shiftMode(mode, 1))}
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
          </div>
          {/* 説明の長さが変わっても、枠の高さは変えない */}
          <p className="mode-description">
            <span key={mode} className="mode-text">
              {info.description}
            </span>
          </p>
          <PromptStyleField
            style={promptStyle}
            recommended={DEFAULT_PROMPT_STYLE[mode]}
            isHost={isHost}
            text={customPrompt.text}
            onChangeStyle={onSetPromptStyle}
            onChangeText={customPrompt.change}
          />
        </section>

        <div className="lobby-people">
          <section
            className="card lobby-members"
            aria-labelledby="members-title"
          >
            <h2 id="members-title" className="card-title">
              メンバー{" "}
              <span className="count" aria-live="polite">
                {connected
                  ? `${members.length} / ${capacity} ${counter}`
                  : "つないでいます…"}
              </span>
            </h2>
            {/* 最大の人数ぶんの枠を、いつも同じ大きさで出す。空いている枠は「待機中」 */}
            <ol className="members">
              {slots.map((m, i) =>
                m ? (
                  // 人の出入りで並びが変わっても、開いているメニューが別の人のものにならないよう、参加者 ID を key にする
                  <li
                    key={m.id}
                    className={m.id === room.playerId ? "member me" : "member"}
                  >
                    <Avatar index={m.avatar} url={m.avatarUrl} />
                    <span className="member-name">{m.name}</span>
                    {/* スマホと PC の幅では、バッジはアイコンだけにする（文字は読み上げ用に残す。Lobby.css） */}
                    <PlayerBadges player={m} isMe={m.id === room.playerId} />
                    {/* 操作のボタンは、名前のすぐ右ではなく枠の右端に置く */}
                    {m.id === room.playerId ? (
                      <RenameButton name={m.name} onRename={onRename} />
                    ) : (
                      isHost && (
                        <HostMenuButton
                          player={m}
                          discordRoom={discordRoom}
                          onTransferHost={onTransferHost}
                          onKick={onKick}
                          phase="lobby"
                          playerCount={members.length}
                        />
                      )
                    )}
                  </li>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 枠の位置そのものが key
                  <li key={i} className="member empty">
                    <WaitingAvatar />
                    待機中…
                  </li>
                ),
              )}
            </ol>
          </section>

          {/* 参加と観戦の切り替え。いまいるほうのボタンは押せない */}
          <div className="lobby-switch">
            <button
              type="button"
              className="btn small ghost"
              disabled={!connected || !watching}
              // いっぱいのときは、押すたびに希望と取り消しを切り替える
              aria-pressed={watching && full ? waiting : undefined}
              title={waiting ? "もう一度押すと、希望を取り消します" : undefined}
              onClick={waiting ? onWatch : onPlay}
            >
              {waiting ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <ArrowUp size={16} aria-hidden="true" />
              )}
              {waiting ? "参加を希望中" : full ? "参加を希望" : "参加"}
            </button>
            <button
              type="button"
              className="btn small ghost"
              disabled={!connected || !roomState || watching}
              onClick={onWatch}
            >
              <ArrowDown size={16} aria-hidden="true" />
              観戦に移動
            </button>
          </div>

          <section
            className="card lobby-watchers"
            aria-labelledby="watchers-title"
          >
            <h2 id="watchers-title" className="card-title">
              観戦者{" "}
              <span className="count" aria-live="polite">
                {watchers.length > 0 && `${watchers.length} ${counter}`}
              </span>
            </h2>
            {watchers.length === 0 ? (
              <p className="watchers-empty">観戦者はいません</p>
            ) : (
              <ol className="members">
                {watchers.map((w) => {
                  const isMe = w.id === room.playerId;
                  return (
                    <li key={w.id} className={isMe ? "member me" : "member"}>
                      <WaitingAvatar />
                      <span className="member-name">{w.name}</span>
                      {isMe && (
                        <span className="badge muted me-badge">あなた</span>
                      )}
                      {w.waiting && (
                        // 名前が切れないよう、アイコンだけにする
                        <span className="badge" title="参加を希望しています">
                          <Hourglass size={12} aria-hidden="true" />
                          <span className="visually-hidden">参加を希望</span>
                        </span>
                      )}
                      {isHost && (
                        <HostMenuButton
                          player={w}
                          discordRoom={discordRoom}
                          onKick={onKick}
                          phase="lobby"
                          playerCount={members.length}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </div>
      </div>
    </Screen>
  );
}

/** 眠っている鳥の絵。空いている枠と、観戦している人に出す。大きさは、参加している人のアバター（.avatar）とそろえる */
function WaitingAvatar() {
  return (
    <img
      src={waitingArt}
      alt=""
      aria-hidden="true"
      width={28}
      height={28}
      className="avatar"
      draggable={false}
    />
  );
}
