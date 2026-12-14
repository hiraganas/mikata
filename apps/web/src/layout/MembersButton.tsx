import {
  DISCORD_ROOM_CAPACITY,
  type Phase,
  type Player,
  type PlayerId,
  ROOM_CAPACITY,
} from "@repo/shared";
import { Eye, Users, X } from "lucide-react";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { Avatar } from "../avatar/Avatar";
import { hostFirst, PlayerBadges } from "../avatar/PlayerBadges";
import { IN_DISCORD } from "../discord";
import { formatRoomId, ROOM_ID_MASK } from "../room";
import { HostMenuButton } from "../screens/lobby/HostMenuButton";
import "./ExitButton.css";
import "./Modal.css";
import "./MembersButton.css";

type Props = {
  /** 部屋の参加者（参加した順）。観戦している人は入らない */
  players: readonly Player[];
  /** 自分の参加者 ID */
  myId: PlayerId;
  /** 自分が観戦しているか（待機画面で観戦に移った人と、Discord でゲームの途中に開いた人など） */
  watching: boolean;
  /** 一覧の上に出すルーム ID。Discord の部屋には人に教えるルーム ID がないので null */
  roomId: string | null;
  /** ルーム ID を隠すか（設定の「プライバシーモード」と、待機画面の切り替えボタン） */
  roomIdHidden: boolean;
  /** いまのフェーズ（キックの確認の説明に使う） */
  phase: Phase;
  /** ホストの「ホストを譲渡」と「部屋からキック」。ゲームの途中でもできる。ホストの画面では、ほかの人の行の右端に「…」を出す */
  onTransferHost: (playerId: PlayerId) => void;
  onKick: (playerId: PlayerId, ban: boolean) => void;
};

/** PC で、吹き出しを出す場所（ボタンの位置から、開いたときに決める） */
type Anchor = { top: number; right: number; tail: number };

/** 吹き出しのしっぽの幅の半分（px）。MembersButton.css の .members-panel::before の border-width と同じ */
const TAIL_HALF_WIDTH = 8;

/** 吹き出しを右へ広げるときも、画面の右端からはこれだけ空ける（px） */
const PANEL_MIN_RIGHT = 8;

/**
 * ヘッダーの右上に置く「メンバー」のボタン（ゲーム中の posting〜result。待機画面には一覧があるので置かない）。
 * 押すと、PC ではボタンの下に右端をそろえた吹き出し（しっぽが角丸にかかるときは、少し右へ広げる）で、スマホでは画面の下のシートで、参加者の一覧を出す。
 * 開いている間は、ほかを暗くする。暗いところ・Esc キー・ボタンをもう一度・「×」で閉じる。作りは HelpMenu と同じ
 */
export function MembersButton({
  players,
  myId,
  watching,
  roomId,
  roomIdHidden,
  phase,
  onTransferHost,
  onKick,
}: Props) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const panelId = useId();
  const titleId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const members = hostFirst(players);
  const isHost = players.some((p) => p.id === myId && p.isHost);

  // 閉じたら、フォーカスをボタンに戻す（一覧の中にあったフォーカスが行き場をなくさないように）
  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    // 吹き出しの右端とボタンの右端をそろえ、しっぽをボタンの真ん中に向ける（スマホのシートでは使わない）
    const rect = buttonRef.current?.getBoundingClientRect();
    const panel = panelRef.current;
    if (rect && panel) {
      const clientWidth = document.documentElement.clientWidth;
      // ボタンの真ん中から、画面の右端まで
      const centerFromRight = clientWidth - (rect.left + rect.width / 2);
      // しっぽが吹き出しの右上の角丸にかかると、角が丸く下がったところとしっぽのあいだがすいて、
      // つながって見えない。しっぽの真ん中を、右端から「角丸 + しっぽの幅の半分」より離す。
      // 足りないときは、吹き出しを右へ広げる（画面の右端からは PANEL_MIN_RIGHT 空ける）
      const radius = Number.parseFloat(
        getComputedStyle(panel).borderTopRightRadius,
      );
      const right = Math.max(
        PANEL_MIN_RIGHT,
        Math.min(
          clientWidth - rect.right,
          centerFromRight - (radius + TAIL_HALF_WIDTH),
        ),
      );
      setAnchor({ top: rect.bottom, right, tail: centerFromRight - right });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    // 開いたら一覧にフォーカスを移し、読み上げで「メンバー」の一覧に入ったことが分かるようにする
    panelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // ホストの「…」のポップアップが開いているときは、そちらだけを閉じる（ブラウザが閉じる）
      if (document.querySelector("dialog[open]")) return;
      // 上の close と同じ（effect の依存に関数を入れないよう、ここに直接書く）
      setOpen(false);
      buttonRef.current?.focus();
    };
    // 画面の大きさが変わると、ボタンと吹き出しの位置がずれるので閉じる
    const onResize = () => setOpen(false);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const panelStyle = anchor
    ? ({
        "--members-top": `${anchor.top}px`,
        "--members-right": `${anchor.right}px`,
        "--members-tail": `${anchor.tail}px`,
      } as CSSProperties)
    : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="exit-button members-button"
        aria-label="メンバー"
        title="メンバー"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <Users size={22} aria-hidden="true" />
      </button>
      {/* 幕と一覧は閉じても消さずに置いておき、CSS でふわっと出し入れする（閉じるときもフェードアウトさせるため） */}
      {/* 暗くする幕。押すと閉じる（キーボードでは Esc キーで閉じる） */}
      <div
        className={open ? "members-overlay open" : "members-overlay"}
        aria-hidden="true"
        onClick={close}
      />
      {/* 閉じている間は visibility: hidden にするので、フォーカスも読み上げも届かない */}
      <div
        ref={panelRef}
        id={panelId}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={open ? "members-panel open" : "members-panel"}
        style={panelStyle}
      >
        <div className="members-panel-head">
          <h2 id={titleId} className="members-panel-title">
            メンバー{" "}
            <span className="count">
              {/* 待機画面と同じく、Discord の外では「羽」で数える */}
              {players.length} /{" "}
              {IN_DISCORD
                ? `${DISCORD_ROOM_CAPACITY} 人`
                : `${ROOM_CAPACITY} 羽`}
            </span>
          </h2>
          {/* スマホのシートだけに出す（PC の吹き出しでは CSS で隠す） */}
          <button
            type="button"
            className="modal-close members-panel-close"
            aria-label="閉じる"
            onClick={close}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {/* ゲーム中は、ルーム ID をヘッダーに出さず、ここに出す */}
        {roomId && (
          <p className="members-panel-room">
            ルーム ID{" "}
            {roomIdHidden ? (
              <>
                <b aria-hidden="true">{ROOM_ID_MASK}</b>
                <span className="visually-hidden">非表示</span>
              </>
            ) : (
              <b>{formatRoomId(roomId)}</b>
            )}
          </p>
        )}
        {/* 入りきらないときは、見出しを残して、ここだけスクロールする */}
        <div className="members-panel-body">
          <ol className="members-panel-list">
            {members.map((m) => (
              <li
                key={m.id}
                className={
                  m.id === myId ? "members-panel-row me" : "members-panel-row"
                }
              >
                <Avatar index={m.avatar} url={m.avatarUrl} />
                <span className="member-name">{m.name}</span>
                <PlayerBadges player={m} isMe={m.id === myId} />
                {isHost && m.id !== myId && (
                  <HostMenuButton
                    player={m}
                    discordRoom={IN_DISCORD}
                    onTransferHost={onTransferHost}
                    onKick={onKick}
                    phase={phase}
                    playerCount={players.length}
                  />
                )}
              </li>
            ))}
          </ol>
          {/* 観戦している人は players に入らない。ほかの観戦者は、ゲーム中はサーバーが送らないので、自分のことだけ出す */}
          {watching && (
            <p className="members-panel-watching">
              <Eye size={16} aria-hidden="true" />
              あなたは観戦中です
            </p>
          )}
        </div>
      </div>
    </>
  );
}
