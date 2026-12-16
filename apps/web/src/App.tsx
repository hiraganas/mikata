import {
  acceptReaction,
  type ClientMessage,
  type Phase,
  type ReactionKind,
  type RoomId,
  type RoomState,
} from "@repo/shared";
import { Unplug, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { leaveRoom } from "./api";
import { hasConsented, saveConsent } from "./consent";
import { DEV_STATE, DevPhaseSwitcher, isDevRoom } from "./dev/DevPhaseSwitcher";
import {
  IN_DISCORD,
  openBotInstall,
  useDiscordEntry,
  useDiscordPresence,
} from "./discord";
import { INITIAL_INVITED_ROOM_ID, leaveInvitePath } from "./inviteLink";
import { AbortButton } from "./layout/AbortButton";
import { ExitButton } from "./layout/ExitButton";
import { Header } from "./layout/Header";
import { HeaderHelpButton } from "./layout/HelpMenu";
import { MembersButton } from "./layout/MembersButton";
import { ReleaseNotesDialog } from "./layout/ReleaseNotesDialog";
import { SettingsButton } from "./layout/SettingsDialog";
import { INITIAL_LEGAL_DOC } from "./legalLinks";
import { MODE_INFO } from "./modes";
import { clearRoomPhotos } from "./photo/RoomPhoto";
import { useOnline } from "./pwa";
import { ReactionLayer, useFloatingReactions } from "./reaction/Reactions";
import { SHOWS_RELEASE_NOTES } from "./releaseNotes";
import { isDiscordRoom, type Room } from "./room";
import { Commenting } from "./screens/Commenting";
import { ConsentDialog } from "./screens/ConsentDialog";
import { DiscordGate } from "./screens/DiscordGate";
import { Lobby } from "./screens/Lobby";
import { PhaseIntro, usePhaseIntro } from "./screens/PhaseIntro";
import { Posting } from "./screens/Posting";
import { PromptIntro, usePromptIntro } from "./screens/PromptIntro";
import { ReconnectDialog, useSavedRoom } from "./screens/ReconnectDialog";
import { Result } from "./screens/Result";
import { Reveal } from "./screens/Reveal";
import {
  GAME_OVER_TEXT,
  KICKED_TEXT,
  RoomEndDialog,
  type RoomEndKind,
} from "./screens/RoomEndDialog";
import { Top } from "./screens/Top";
import { Watching } from "./screens/Watching";
import {
  clearSession,
  loadCurrentSession,
  saveLastName,
  saveSession,
} from "./session";
import { useSettings } from "./settings";
import {
  type ConnectionEnd,
  type RoomNotice,
  useRoomConnection,
} from "./useRoomConnection";
import "./App.css";

/** 部屋に戻れなくなったときに、トップ画面に出すお知らせ */
/** ゲームを中断して待機画面に戻ったときに出す、サーバーが知らせてきた理由 */
const ABORT_NOTICES: Record<RoomNotice, string> = {
  posterLeft: "写真を出した人が退出したので、ゲームを中断しました",
};

const END_NOTICES: Record<ConnectionEnd, string> = {
  invalid: "部屋に戻れませんでした。もう一度ルーム ID を入れてください。",
  replaced: "別の画面でこの部屋に入ったので、この画面はつながりを切りました。",
  // Web 版では、トップ画面に戻る前に RoomEndDialog で知らせるので、トップ画面には出さない
  kicked: "",
  gameOver: "",
};

/** Discord で、部屋に戻れなくなったときのお知らせ（「もう一度入る」のボタンと一緒に出す） */
const DISCORD_END_NOTICES: Record<ConnectionEnd, string> = {
  invalid: "部屋に戻れませんでした。",
  replaced: "別の画面でこの部屋に入ったので、この画面はつながりを切りました。",
  kicked: KICKED_TEXT,
  gameOver: GAME_OVER_TEXT,
};

/**
 * Discord で、部屋がなくなったとき（後片付けのあと・観戦者から外れたとき）に、自動で入り直す間隔の下限。
 * 入り直してもすぐ同じことになるときに、入り直しを繰り返さないため
 */
const DISCORD_AUTO_REJOIN_MS = 10_000;

/** 画面の下のお知らせ（サーバーが操作を受け付けなかったとき、コピーしたときなど）を、出しておく時間 */
const TOAST_MS = 4000;

export function App() {
  const [room, setRoom] = useState<Room | null>(null);
  // 開き直したとき（再読み込みも）は、前に入っていた部屋に自動では戻らない。
  // トップ画面で「再接続しますか？」と聞き、「再接続」を押したときだけ戻る
  const saved = useSavedRoom();
  // ルームの URL（/room/482915）で開いたときの、参加するルーム ID。部屋に入るか、参加のポップアップを閉じたら null
  const [invitedRoomId, setInvitedRoomId] = useState<RoomId | null>(
    IN_DISCORD ? null : INITIAL_INVITED_ROOM_ID,
  );
  const endInvite = () => {
    setInvitedRoomId(null);
    leaveInvitePath();
  };
  // ルーム ID を隠しているか（ヘッダーと待機画面）。部屋に入るたびに設定の値に戻し、待機画面のボタンで切り替える。
  // 部屋にいるあいだに設定を変えたら、その部屋にもすぐ反映する（ゲーム中は、切り替えのボタンがないため）
  const { privacyMode } = useSettings();
  const [roomIdHidden, setRoomIdHidden] = useState(privacyMode);
  const [lastPrivacyMode, setLastPrivacyMode] = useState(privacyMode);
  if (lastPrivacyMode !== privacyMode) {
    setLastPrivacyMode(privacyMode);
    setRoomIdHidden(privacyMode);
  }
  // 開発用の仮の部屋（DevPhaseSwitcher）で出すフェーズ。本物の部屋のフェーズは、サーバーから受け取る
  const [devPhase, setDevPhase] = useState<Phase>("lobby");
  const [notice, setNotice] = useState("");
  // 部屋を出ることになったとき（ゲームの途中で、ほかの人がみんな退出した・ホストに外された）。
  // 画面はそのまま、上にポップアップを出し、「トップに戻る」でトップ画面に戻る
  const [roomEnd, setRoomEnd] = useState<RoomEndKind | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const notify = (text: string) => setToast({ id: Date.now(), text });
  // サーバーが先に知らせてきた、ゲームを中断した理由。待機画面に戻ったときに出す
  const [abortNotice, setAbortNotice] = useState<RoomNotice | null>(null);
  const floating = useFloatingReactions();
  // 新しいバージョンになって初めて開いたときに出す、変更内容。閉じたら、もう出さない
  const [releaseNotes, setReleaseNotes] = useState(SHOWS_RELEASE_NOTES);

  /** keepSession: 保存した参加者の情報を消さない（別のタブが同じ参加者でつないだときは、そのタブが使っているため） */
  const backToTop = (message = "", keepSession = false) => {
    if (room && !keepSession) clearSession(room.roomId);
    clearRoomPhotos();
    setRoom(null);
    setDevPhase("lobby");
    setNotice(message);
  };

  // Discord の中では、利用規約とプライバシーポリシーに同意したか（#171）。同意するまで、同意のポップアップを出して待つ
  const [consented, setConsented] = useState(
    () => !IN_DISCORD || hasConsented(),
  );
  // Discord の中では、開いたら（同意したら）すぐインスタンスの部屋に入る
  const discord = useDiscordEntry((r) => {
    clearRoomPhotos();
    setRoom(r);
  }, consented);
  const lastAutoRejoin = useRef(0);
  const endDiscord = (reason: ConnectionEnd) => {
    clearRoomPhotos();
    setRoom(null);
    // 部屋がなくなったときは、自動で入り直す（新しい部屋か、観戦者として入る）
    const now = Date.now();
    if (
      reason === "invalid" &&
      now - lastAutoRejoin.current > DISCORD_AUTO_REJOIN_MS
    ) {
      lastAutoRejoin.current = now;
      void discord.enter();
      return;
    }
    discord.fail(DISCORD_END_NOTICES[reason]);
  };

  const dev = isDevRoom(room);
  const connection = useRoomConnection(dev ? null : room, {
    onEnd: (reason) => {
      if (IN_DISCORD) endDiscord(reason);
      // ゲームの画面を残したまま、上にポップアップを出す（トップ画面には「トップに戻る」で戻る）
      else if (reason === "gameOver" || reason === "kicked") setRoomEnd(reason);
      else backToTop(END_NOTICES[reason], reason === "replaced");
    },
    onReaction: floating.add,
    onError: notify,
    onNotice: setAbortNotice,
  });
  const roomState = dev ? { ...DEV_STATE, phase: devPhase } : connection.state;
  // Discord のプロフィールに、進み具合と人数を出す（Rich Presence）
  useDiscordPresence(discord.session, roomState);
  // つながるまでは待機画面を出す（待機画面に「つないでいます…」が出る）
  const phase = roomState?.phase ?? "lobby";
  // 投稿が始まったときの、お題の演出（#151）
  const promptIntro = usePromptIntro(roomState);
  // コメント・共有に進んだときの演出
  const phaseIntro = usePhaseIntro(roomState);

  // 結果から「ルームに戻る」「もう一度」で新しいゲームになったら、前のゲームの写真（サーバーでも消した）を捨てる
  useEffect(() => {
    if (phase === "lobby" || phase === "posting") clearRoomPhotos();
  }, [phase]);

  // ゲームの途中（投稿・コメント・共有）から待機画面に戻ったら、ホストが中断したので知らせる
  // （ふりかえりからの「ルームに戻る」では知らせない）
  const isHost =
    roomState?.players.some((p) => p.id === room?.playerId && p.isHost) ??
    false;
  // サーバーが理由を先に知らせてきたとき（アイデアハックで、写真を投稿した人が抜けたとき）は、その理由を出す。
  // そのときは、新しくホストになった人にも出す
  const [lastPhase, setLastPhase] = useState(phase);
  if (lastPhase !== phase) {
    setLastPhase(phase);
    if (
      phase === "lobby" &&
      (lastPhase === "posting" ||
        lastPhase === "commenting" ||
        lastPhase === "reveal")
    ) {
      if (abortNotice) notify(ABORT_NOTICES[abortNotice]);
      else if (!isHost) notify("ホストがゲームを中断しました");
    }
    if (abortNotice) setAbortNotice(null);
  }

  // お知らせは、しばらくしたら消す
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  // リアクション: 1 秒に送れる数を超えた分は、サーバーに送らず、浮かべもしない（サーバーと同じ数で止める）。
  // 自分の画面では、サーバーの返事を待たずにすぐ浮かべる（サーバーは押した人には送り返さない）
  const reactionHistory = useRef<number[]>([]);
  const react = (kind: ReactionKind) => {
    const history = acceptReaction(reactionHistory.current, Date.now());
    if (!history) return;
    reactionHistory.current = history;
    connection.send({ type: "reaction", kind });
    floating.add(kind);
  };

  const enter = (r: Room) => {
    // ルームの URL から別の部屋に入ったら、前に入っていた部屋からは抜ける（「再接続しますか？」と聞いていないため）
    const previous = invitedRoomId ? loadCurrentSession() : null;
    if (previous && previous.playerId !== r.playerId) {
      void leaveRoom(previous).catch(() => {});
    }
    endInvite();
    // 前に入っていた部屋の分は、saveSession が消す
    saved.clear();
    saveSession(r);
    setRoom(r);
    setRoomIdHidden(privacyMode);
    setDevPhase("lobby");
    setNotice("");
  };
  // 「再接続しますか？」の「再接続」。保存していた参加者の情報で、前の部屋につなぎ直す
  const reconnect = (r: Room) => {
    endInvite();
    saved.clear();
    setRoom(r);
    setRoomIdHidden(privacyMode);
    setDevPhase("lobby");
    setNotice("");
  };
  // 「再接続しますか？」の「キャンセル」。「退出」と同じくサーバーから参加者を消す
  // （ホストなら、次の人がホストになる。ゲームの途中なら、抜けた人を待たずに進む。#149）
  const cancelReconnect = (r: Room) => {
    saved.clear();
    void leaveRoom(r).catch(() => {});
    clearSession(r.roomId);
  };
  // 「退出」（ゲームの途中でもできる）。サーバーから参加者を消す（届かなくても、画面はトップに戻す）
  const exit = () => {
    if (room && !dev) void leaveRoom(room).catch(() => {});
    backToTop();
  };
  // 変更内容は、遊んでいる途中には出さない。トップ画面（Discord にはないので、待機画面）で、
  // 先に答えてもらうもの（再接続するか・ルームの URL での参加）と、URL で開いた文書がないときに出す
  const canShowReleaseNotes = IN_DISCORD
    ? roomState?.phase === "lobby"
    : !room && !saved.pending && !invitedRoomId && !INITIAL_LEGAL_DOC;
  // 開発用の仮の部屋では、サーバーにつながないので、主なボタンで自分の画面だけ次のフェーズに進める
  const send = dev ? () => {} : connection.send;
  // インターネットにつながっていないときは、画面の上に出す（PWA で、つながっていないときに開いたときも）
  const online = useOnline();

  return (
    <div className="app">
      {/* 開発用の画面は、開発サーバー（pnpm dev など）でだけ出す。デプロイした画面と Discord の中には出さない */}
      {import.meta.env.DEV && !IN_DISCORD && (
        <DevPhaseSwitcher
          room={room}
          phase={phase}
          onChange={(r, p) => {
            setRoom(r);
            setDevPhase(p);
          }}
        />
      )}
      {room && (
        <Header
          phase={phase}
          // ゲーム中に、いまのモードを出す（モードの名前は待機画面にしか出ていないため）
          mode={roomState?.mode ?? null}
          // 退出ボタンは、待機画面だけでなくゲームの途中でも出す（#149）。
          // Discord では出さない（抜けるときは Discord の操作で閉じる）。トップ画面がないので、待機画面の右上にヘルプを置く
          // ゲームの途中（投稿・コメント・共有）では、ホストに「中断」を出す。まちがえて始めたときに、
          // 全員を待機画面に戻してモードを選び直せるようにする（ふりかえりには「ルームに戻る」がある）
          leading={
            <>
              {!IN_DISCORD && (
                <ExitButton
                  phase={phase}
                  watching={roomState?.watching ?? false}
                  onExit={exit}
                />
              )}
              {isHost &&
                (phase === "posting" ||
                  phase === "commenting" ||
                  phase === "reveal") && (
                  <AbortButton
                    onAbort={() => send({ type: "returnToLobby" })}
                  />
                )}
            </>
          }
          // ゲーム中は、右上の「メンバー」から参加者の一覧を見られる（待機画面には一覧があるので出さない）。
          // 右端の歯車から、トップ画面と同じ「設定」を開ける。
          // 開いているあいだにゲームが始まっても閉じないよう、どのフェーズでも同じ場所に置く
          trailing={
            <>
              {phase === "lobby" ? (
                IN_DISCORD && <HeaderHelpButton />
              ) : roomState ? (
                <MembersButton
                  players={roomState.players}
                  myId={room.playerId}
                  watching={roomState.watching}
                  roomId={isDiscordRoom(room) ? null : room.roomId}
                  roomIdHidden={roomIdHidden}
                  phase={phase}
                  onTransferHost={(playerId) =>
                    send({ type: "transferHost", playerId })
                  }
                  onKick={(playerId, ban) =>
                    send({ type: "kick", playerId, ban })
                  }
                />
              ) : null}
              <SettingsButton />
            </>
          }
        />
      )}
      {!online && (
        <p className="connection-banner" role="status">
          <WifiOff size={16} aria-hidden="true" />
          インターネットにつながっていません
        </p>
      )}
      {/* 一度つながってから切れたとき。待機画面は参加者の数のところに出すので、ここには出さない。
          インターネットにつながっていないときは、上のお知らせだけにする */}
      {online &&
        room &&
        !dev &&
        roomState &&
        !connection.connected &&
        !roomEnd && (
          <p className="connection-banner" role="status">
            <Unplug size={16} aria-hidden="true" />
            サーバーとの接続が切れました。つなぎ直しています…
          </p>
        )}
      {/* トップ画面は、PC で大きく見せたいので横に広げる。
          お題の演出と、コメント・共有に進んだときの演出のあいだは、下の画面にフォーカスが移らないようにする */}
      <main
        className={room ? "app-main" : "app-main wide"}
        inert={promptIntro.intro !== null || phaseIntro.intro !== null}
      >
        {room ? (
          <PhaseScreen
            room={room}
            roomState={roomState}
            connected={dev || connection.connected}
            send={send}
            phase={phase}
            roomIdHidden={roomIdHidden}
            onChangeRoomIdHidden={setRoomIdHidden}
            onReact={react}
            onNotify={notify}
            onAddDiscordBot={() => {
              if (discord.session) void openBotInstall(discord.session);
            }}
          />
        ) : IN_DISCORD ? (
          <DiscordGate
            gate={discord.gate}
            onRetry={() => void discord.enter()}
          />
        ) : (
          <Top
            onEnter={enter}
            notice={notice}
            invitedRoomId={invitedRoomId}
            onInviteClose={endInvite}
          />
        )}
      </main>
      {roomEnd && (
        <RoomEndDialog
          kind={roomEnd}
          onClose={() => {
            setRoomEnd(null);
            backToTop();
          }}
        />
      )}
      {!consented && (
        <ConsentDialog
          onAgree={() => {
            saveConsent();
            setConsented(true);
          }}
        />
      )}
      {/* ルームの URL で別の部屋に来たときは、参加のポップアップを先に出し、閉じたら聞く */}
      {!room &&
        saved.room &&
        (!invitedRoomId || invitedRoomId === saved.room.roomId) && (
          <ReconnectDialog
            roomId={saved.room.roomId}
            roomIdHidden={privacyMode}
            onReconnect={() => saved.room && reconnect(saved.room)}
            onCancel={() => saved.room && cancelReconnect(saved.room)}
          />
        )}
      {releaseNotes && canShowReleaseNotes && (
        <ReleaseNotesDialog onClose={() => setReleaseNotes(false)} />
      )}
      {promptIntro.intro && (
        <PromptIntro
          key={promptIntro.intro.step}
          prompt={promptIntro.intro.prompt}
          onEnd={promptIntro.end}
        />
      )}
      {phaseIntro.intro && (
        <PhaseIntro
          key={phaseIntro.intro.step}
          text={phaseIntro.intro.text}
          onEnd={phaseIntro.end}
        />
      )}
      {phase === "reveal" && (
        <ReactionLayer
          items={floating.items}
          mode={roomState?.mode}
          onDone={floating.remove}
        />
      )}
      {toast && (
        <p key={toast.id} className="toast" role="alert">
          {toast.text}
        </p>
      )}
    </div>
  );
}

type PhaseScreenProps = {
  room: Room;
  roomState: RoomState | null;
  connected: boolean;
  send: (message: ClientMessage) => void;
  phase: Phase;
  /** ルーム ID を隠しているか */
  roomIdHidden: boolean;
  onChangeRoomIdHidden: (hidden: boolean) => void;
  onReact: (kind: ReactionKind) => void;
  /** 画面の下に、短いお知らせを出す */
  onNotify: (text: string) => void;
  /** Discord の部屋で、Bot（このアプリ）をサーバーに追加する Discord の画面を開く */
  onAddDiscordBot: () => void;
};

/** いまのフェーズの画面 */
function PhaseScreen({
  room,
  roomState,
  connected,
  send,
  phase,
  roomIdHidden,
  onChangeRoomIdHidden,
  onReact,
  onNotify,
  onAddDiscordBot,
}: PhaseScreenProps) {
  const mode = roomState?.mode ?? "casual";
  // 観戦している人は、ゲームが始まったら、ひっくり返しが始まるまで待つ
  // （待機画面はほかの人と同じものを出し、参加に切り替えられるようにする）
  if (roomState?.watching && (phase === "posting" || phase === "commenting")) {
    return <Watching roomState={roomState} />;
  }
  switch (phase) {
    case "lobby":
      return (
        <Lobby
          room={room}
          roomState={roomState}
          connected={connected}
          roomIdHidden={roomIdHidden}
          onChangeRoomIdHidden={onChangeRoomIdHidden}
          onNotify={onNotify}
          onStart={() => send({ type: "start" })}
          onRename={(name) => {
            send({ type: "rename", name });
            // 次に部屋を作る・参加するときの名前にも使う（Discord では Discord の名前を使うので、保存しない）
            if (!IN_DISCORD) saveLastName(name);
          }}
          onTransferHost={(playerId) =>
            send({ type: "transferHost", playerId })
          }
          onKick={(playerId, ban) => send({ type: "kick", playerId, ban })}
          onPlay={() => send({ type: "play" })}
          onWatch={() => send({ type: "watch" })}
          onSetMode={(mode) => send({ type: "setMode", mode })}
          onSetPromptStyle={(style) => send({ type: "setPromptStyle", style })}
          onSetCustomPrompt={(text) => send({ type: "setCustomPrompt", text })}
          onSetChannelPost={(enabled) =>
            send({ type: "setChannelPost", enabled })
          }
          onAddDiscordBot={onAddDiscordBot}
          onCheckDiscordBot={() => send({ type: "checkDiscordBot" })}
        />
      );
    case "posting":
      return (
        <Posting
          room={room}
          roomState={roomState}
          connected={connected}
          // お題はサーバーが始めたときに決め、全員に同じものを送る。「なし」なら null で、出さない
          prompt={roomState?.prompt ?? null}
          send={send}
        />
      );
    case "commenting":
      return (
        <Commenting
          room={room}
          roomState={roomState}
          connected={connected}
          question={MODE_INFO[mode].commentQuestion}
          send={send}
        />
      );
    case "reveal":
      return (
        <Reveal
          room={room}
          roomState={roomState}
          connected={connected}
          send={send}
          onReact={onReact}
        />
      );
    case "result":
      return (
        <Result
          room={room}
          roomState={roomState}
          connected={connected}
          send={send}
        />
      );
  }
}
