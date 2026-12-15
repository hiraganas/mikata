import {
  type ClientMessage,
  type CommentId,
  hasExclamations,
  type Photo,
  type PlayerId,
  type ReactionKind,
  type RevealCursor,
  type RoomState,
} from "@repo/shared";
import { CircleUserRound, Lock } from "lucide-react";
import { useState } from "react";
import iMark from "../assets/comment-marks/i.webp";
import { Avatar } from "../avatar/Avatar";
import { Screen } from "../layout/Screen";
import { Magnifier } from "../photo/Magnifier";
import { RoomPhoto } from "../photo/RoomPhoto";
import { useHiddenMagnifiers } from "../photo/useHiddenMagnifiers";
import { ReactionBar } from "../reaction/Reactions";
import type { Room } from "../room";
import { CommentCard } from "./CommentCard";
import { ReadyActions } from "./ReadyActions";
import "./Reveal.css";

type Props = {
  room: Room;
  roomState: RoomState | null;
  /** いまサーバーとつながっているか */
  connected: boolean;
  send: (message: ClientMessage) => void;
  /** リアクションのボタンを押したとき */
  onReact: (kind: ReactionKind) => void;
};

/**
 * ホストのボタンの文。押すと、サーバーが全員の画面をそろえて 1 つ進める。
 * 本人のコメントを明かすときも、みんなの最初のコメントを開くときも、同じ「コメントを開く」にする
 */
function actionLabel(cursor: RevealCursor): string {
  if (!cursor.reasonRevealed) return "コメントを開く";
  if (cursor.openedComments < cursor.totalComments) {
    return cursor.openedComments === 0 ? "コメントを開く" : "次のコメントへ";
  }
  return "みんなのコメントへ";
}

/**
 * ひっくり返し（reveal）。写真ごとに、まず本人のコメント（撮った理由）と撮った人をひっくり返し、
 * そのあとみんなのコメントを 1 件ずつ開く。
 * 開くのはホストで、サーバーが全員の画面で同時に開く。みんなはリアクションを送れる。
 * 全部開いたあとにホストが「みんなのコメントへ」を押すと、写真の上に全員ぶんの虫眼鏡を出し、ボタンが全員の「準備OK」に変わる。
 * カジュアルでは、ここで初めて、ほかの人のコメントに「！」をつけられるようになり、全員ぶんの数がその場で変わる。
 * つながっている人が全員押したら（ホストは長押しで待たずに）、サーバーが次の写真（最後の写真ならふりかえり）に進める。
 * PC・横向きのタブレットでは、写真を左、本人のコメントとみんなのコメントを右に並べる。
 * 開いたコメントは、新しく開いたものを一番上に出し、前に開いたものは下へずらしていく。
 * 演出では光の点滅・強い画面の反転・急な場面転換を使わず、ふわっと出す・ゆっくり回す（CLAUDE.md の判断の基準）
 */
export function Reveal({ room, roomState, connected, send, onReact }: Props) {
  // 押したときの step。サーバーから次の状態が届くまで、ボタンを押せないようにする
  const [pressedStep, setPressedStep] = useState<number | null>(null);
  // コメントのカードのボタンで隠した虫眼鏡
  const { hidden, toggle } = useHiddenMagnifiers();
  const cursor = roomState?.reveal ?? null;
  const photos = roomState?.photos ?? [];
  const photo = cursor ? photos[cursor.photoIndex] : undefined;

  if (!roomState || !cursor || !photo) {
    return (
      <Screen>
        <p className="placeholder">読み込んでいます…</p>
      </Screen>
    );
  }

  const playerOf = (id: PlayerId) => {
    // ひっくり返し・結果のあいだに抜けた人の写真とコメントも残るので、抜けた人からも探す
    const p = [...roomState.players, ...roomState.leftPlayers].find(
      (p) => p.id === id,
    );
    return {
      name: p?.name ?? "？",
      avatar: p?.avatar ?? 0,
      avatarUrl: p?.avatarUrl ?? null,
    };
  };
  // 写真の上に置く虫眼鏡。コメントを開くあいだ（最後のコメントも）は、いま開いたコメントのものだけ。
  // 全部開いて「準備OK」を待つあいだは全部。コメントのカードのボタンで隠したものは出さない
  const markers = (
    cursor.awaitingReady
      ? photo.comments
      : photo.comments.slice(
          Math.max(0, cursor.openedComments - 1),
          cursor.openedComments,
        )
  ).filter((c) => !hidden.has(c.id));
  const me = roomState.players.find((p) => p.id === room.playerId);
  // スマホでの写真の大きさ。コメントを開いたら少し小さくし、理由のカードとコメントが入るようにする
  // （PC では、写真の横にカードを並べるので、大きさを変えない）
  const photoSize = cursor.openedComments > 0 ? "medium" : "large";
  const advance = () => {
    setPressedStep(roomState.step);
    send({ type: "advance", step: roomState.step });
  };

  return (
    <Screen
      actions={
        <>
          {/* 観戦している人（Discord でゲームの途中に開いた人）は、見るだけ。ほかの人のリアクションは浮かぶ */}
          {!roomState.watching && (
            <ReactionBar
              mode={roomState.mode}
              onReact={onReact}
              disabled={!connected}
            />
          )}
          {cursor.awaitingReady ? (
            <ReadyActions
              roomState={roomState}
              me={room.playerId}
              connected={connected}
              send={send}
            />
          ) : me?.isHost ? (
            <button
              type="button"
              className="btn"
              onClick={advance}
              disabled={!connected || pressedStep === roomState.step}
            >
              {actionLabel(cursor)}
            </button>
          ) : (
            <button type="button" className="btn" disabled>
              ホストが進めるのを待っています
            </button>
          )}
        </>
      }
    >
      <div className="reveal">
        <div className="reveal-main">
          <div className="reveal-head">
            <span className="counter">
              {cursor.photoIndex + 1} / {photos.length} 枚目
            </span>
            {/* 自分の写真だけは、ひっくり返す前から自分には分かる */}
            {photo.authorId === room.playerId && !cursor.reasonRevealed && (
              <span className="badge">あなたの写真</span>
            )}
            {roomState.watching && <span className="badge muted">観戦中</span>}
          </div>
          {/* 写真を変えたら作り直し、ふわっと出す */}
          <RoomPhoto
            key={photo.id}
            room={room}
            postId={photo.id}
            alt={`${cursor.photoIndex + 1} 枚目の写真`}
            className={`${photoSize} appear`}
            fitMagnifiers
          >
            {markers.map(
              (c) =>
                c.point && (
                  <Magnifier
                    key={c.id}
                    point={c.point}
                    avatar={playerOf(c.authorId).avatar}
                    avatarUrl={playerOf(c.authorId).avatarUrl}
                    appear
                  />
                ),
            )}
          </RoomPhoto>
        </div>
        <div className="reveal-side">
          {/* 写真を変えたら作り直す（理由のカードを、表に戻すときに回さないため） */}
          <RevealBody
            key={photo.id}
            cursor={cursor}
            photo={photo}
            playerOf={playerOf}
            me={room.playerId}
            hiddenMagnifiers={hidden}
            onToggleMagnifier={toggle}
            onExclaim={
              hasExclamations(roomState.mode) &&
              cursor.awaitingReady &&
              !roomState.watching
                ? (commentId, on) => send({ type: "exclaim", commentId, on })
                : undefined
            }
            connected={connected}
          />
        </div>
      </div>
    </Screen>
  );
}

type BodyProps = {
  cursor: RevealCursor;
  photo: Photo;
  playerOf: (id: PlayerId) => {
    name: string;
    avatar: number;
    avatarUrl: string | null;
  };
  me: PlayerId;
  /** コメントのカードのボタンで隠した虫眼鏡 */
  hiddenMagnifiers: ReadonlySet<CommentId>;
  onToggleMagnifier: (id: CommentId) => void;
  /**
   * ほかの人のコメントに「！」をつける・取り消す。
   * カジュアルでないとき・コメントを 1 件ずつ開いているあいだ・観戦している人は undefined
   */
  onExclaim?: (id: CommentId, on: boolean) => void;
  connected: boolean;
};

/**
 * 写真の下（PC では写真の右）。いちばん上に本人のコメント（撮った理由）のカードを置き、ひっくり返すと
 * ゆっくり回って理由と撮った人が出る。その下に、開いたみんなのコメントを全部並べる。
 * いま開いたものを一番上に大きく（オレンジの枠で）出し、前に開いたものはその下へずらしていく。
 * スマホで 1 画面に入りきらないときは、画面の中身をスクロールする
 */
function RevealBody({
  cursor,
  photo,
  playerOf,
  me,
  hiddenMagnifiers,
  onToggleMagnifier,
  onExclaim,
  connected,
}: BodyProps) {
  // サーバーは、開いたコメントだけを、開いた順に送ってくる。新しく開いたものを一番上に出すので、逆に並べる
  const opened = [...photo.comments].reverse();
  // 自分のコメントしかなければ、「！」をつけられるものがないので、案内を出さない
  const canExclaimAny = onExclaim && opened.some((c) => c.authorId !== me);
  return (
    <>
      <ReasonCard
        revealed={cursor.reasonRevealed}
        reason={photo.reason}
        author={
          photo.authorId === me
            ? "あなた"
            : photo.authorId
              ? `${playerOf(photo.authorId).name}さん`
              : null
        }
        avatar={photo.authorId ? playerOf(photo.authorId) : null}
      />
      {opened.length > 0 ? (
        <>
          <div className="reveal-comments-head">
            <span className="counter">
              {cursor.awaitingReady
                ? `${cursor.totalComments} 件のコメント`
                : `${cursor.openedComments} / ${cursor.totalComments} 件目のコメント`}
            </span>
            {canExclaimAny && (
              <span className="reveal-exclaim-hint">
                良いと思ったコメントに「！」を押そう
              </span>
            )}
          </div>
          <ul className="comments reveal-comments">
            {opened.map((c, i) => {
              const current = i === 0;
              return (
                // コメント ID を key にして、前に開いたカードは作り直さずに下へずらす
                <li
                  key={c.id}
                  className={current ? "reveal-comment-new" : undefined}
                >
                  {/* 新しく開いたときに、場所を空けて右から出すための箱（Reveal.css） */}
                  <div className="reveal-comment-body">
                    <CommentCard
                      big={current}
                      bikkuri
                      {...playerOf(c.authorId)}
                      text={c.text}
                      pointed={c.point !== null}
                      magnifierVisible={!hiddenMagnifiers.has(c.id)}
                      // 写真の上に虫眼鏡を出しているもの（いま開いたものか、「準備OK」を待つあいだ）だけ切り替えられる
                      onToggleMagnifier={
                        current || cursor.awaitingReady
                          ? () => onToggleMagnifier(c.id)
                          : undefined
                      }
                      exclaimed={c.exclaimed}
                      // 1 件ずつ開いているあいだは、「！」のボタンも数も出さない
                      exclamations={
                        cursor.awaitingReady ? c.exclamations : null
                      }
                      // 自分のコメントにはつけられない
                      onExclaim={
                        onExclaim && c.authorId !== me
                          ? (on) => onExclaim(c.id, on)
                          : undefined
                      }
                      exclaimDisabled={!connected}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : cursor.totalComments > 0 ? (
        <p className="placeholder with-icon">
          <Lock size={16} aria-hidden="true" />
          みんなのコメント（{cursor.totalComments} 件）は、まだ閉じています
        </p>
      ) : (
        <p className="hint">この写真には、コメントがありませんでした。</p>
      )}
    </>
  );
}

type ReasonCardProps = {
  revealed: boolean;
  reason: string | null;
  /** 撮った人（「あおいさん」「あなた」）。ひっくり返すまでは null */
  author: string | null;
  /** 撮った人のアバター。ひっくり返すまでは null */
  avatar: { avatar: number; avatarUrl: string | null } | null;
};

/**
 * 撮った理由（本人のコメント）のカード。ほかの人のコメントと同じく、左にアバターを置く（大きさは Reveal.css の .reason-avatar）。
 * ひっくり返す前は、撮った人を隠したまま、人の形のアイコンと「本人のコメントは…？」を出す。
 * 文は、アイコンを除いた残りの幅の真ん中に置く（枠の幅の真ん中ではない）。
 * ひっくり返すと、ゆっくり回って裏の撮った人のアバター・「i」の絵・名前・理由が出る
 */
function ReasonCard({ revealed, reason, author, avatar }: ReasonCardProps) {
  return (
    <div className={revealed ? "flip flipped" : "flip"}>
      <div className="flip-inner">
        <div className="flip-face front" aria-hidden={revealed}>
          {/* 撮った人は、ひっくり返すまで隠す（CLAUDE.md の判断の基準）。誰でもない人の形のアイコンを出す */}
          <CircleUserRound
            className="reason-avatar unknown"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="flip-question">本人のコメントは…？</span>
        </div>
        <div className="flip-face back" aria-hidden={!revealed}>
          {revealed && (
            <>
              <Avatar
                index={avatar?.avatar ?? 0}
                url={avatar?.avatarUrl}
                size={48}
                className="reason-avatar"
              />
              <img
                src={iMark}
                alt=""
                width={52}
                height={144}
                className="reason-mark"
                draggable={false}
              />
              <div className="flip-body">
                <div className="flip-label">{author}のコメント</div>
                <div className="flip-reason">{reason}</div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
