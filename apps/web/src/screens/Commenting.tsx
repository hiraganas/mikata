import {
  type ClientMessage,
  COMMENT_MAX_LENGTH,
  type CommentPoint,
  CommentTextSchema,
  DEFAULT_MAGNIFIER_SIZE,
  type MagnifierSize,
  type PostId,
  type RoomState,
} from "@repo/shared";
import { Image as ImageIcon, Lock, Pencil, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { isOverLimit, LimitedTextarea } from "../form/LimitedTextarea";
import { Screen } from "../layout/Screen";
import { Magnifier } from "../photo/Magnifier";
import { tipToLens } from "../photo/magnifierArt";
import { RoomPhoto } from "../photo/RoomPhoto";
import type { Room } from "../room";
import { Countdown } from "./Countdown";
import { HostSkipButton } from "./HostSkipButton";
import { PlayerProgress } from "./PlayerProgress";
import "./Commenting.css";
import "./wait.css";

type Props = {
  room: Room;
  roomState: RoomState | null;
  /** いまサーバーとつながっているか */
  connected: boolean;
  /** モードごとの問いかけの文 */
  question: string;
  send: (message: ClientMessage) => void;
};

/**
 * コメント（commenting）。ほかの人の写真を 1 枚ずつ出し、思ったことを書いて「次へ」で進む。進むペースは各自。
 * 最後の写真で「書き終えた」を押したら、みんなを待つ。待っているあいだは、写真ごとに「書き直す」で書き直せる
 */
export function Commenting(props: Props) {
  const { room, roomState, send } = props;
  const me = roomState?.players.find((p) => p.id === room.playerId);
  // 書き直している写真の番号。書き直していなければ null
  const [rewrite, setRewrite] = useState<number | null>(null);
  // 写真がない人（ほかの人の写真がない人）は、サーバーがはじめから終えたことにする
  return roomState && me?.done ? (
    <CommentingWait
      {...props}
      roomState={roomState}
      onRewrite={(i) => {
        setRewrite(i);
        // 書き終えていないことに戻すと、サーバーから届く状態で書く画面に切り替わる
        send({ type: "resumeCommenting" });
      }}
    />
  ) : (
    <CommentingForm {...props} rewrite={rewrite} />
  );
}

/** 虫眼鏡の大きさの選択肢 */
const MAGNIFIER_SIZES: readonly { value: MagnifierSize; label: string }[] = [
  { value: "small", label: "小" },
  { value: "medium", label: "中" },
  { value: "large", label: "大" },
];

/** 書いている途中のコメント（写真ごと）。まだ触っていないものは、サーバーに送ったコメントから始める */
type Draft = {
  text?: string;
  /** 写真の一部分へのコメントにするか */
  part?: boolean;
  /** 虫眼鏡を置いた場所 */
  point?: Pick<CommentPoint, "x" | "y"> | null;
  /** 虫眼鏡の大きさ */
  size?: MagnifierSize;
};

function CommentingForm({
  roomState,
  room,
  connected,
  question,
  send,
  rewrite,
}: Props & {
  /** 書き終えたあとで書き直すときの、写真の番号。その写真だけを書き直して、待ち画面に戻る */
  rewrite: number | null;
}) {
  const photos = roomState?.photos ?? [];
  const sent = roomState?.myComments ?? {};
  // 虫眼鏡に出す、自分のアバター
  const me = roomState?.players.find((p) => p.id === room.playerId);
  // 見ている写真。番号のほかに写真の ID も持ち、途中で抜けた人の写真が消えても（#149）、同じ写真のままにする
  const [position, setPosition] = useState<{ index: number; id?: PostId }>(
    () => ({ index: rewrite ?? 0, id: photos[rewrite ?? 0]?.id }),
  );
  const [drafts, setDrafts] = useState<Record<PostId, Draft>>({});

  const found = photos.findIndex((p) => p.id === position.id);
  // 見ていた写真が消えたら、同じ番号の写真（次の写真）にする
  const i =
    found >= 0
      ? found
      : Math.min(position.index, Math.max(0, photos.length - 1));
  const photo = photos[i];
  const photoId = photo?.id;
  // ほかの人に「1 / 3 枚目」と出せるよう、いま書いている写真を知らせる。
  // 切れているあいだに進んだ分も伝わるよう、つなぎ直したときにも送る
  useEffect(() => {
    if (connected && photoId) send({ type: "viewPhoto", postId: photoId });
  }, [connected, photoId, send]);
  const moveTo = (to: number) => setPosition({ index: to, id: photos[to]?.id });
  // 最後の写真か、書き直しのときは、「次へ」の代わりに「書き終えた」を出す
  const finishing = i === photos.length - 1 || rewrite !== null;
  const draft = photo ? (drafts[photo.id] ?? {}) : {};
  const saved = photo ? sent[photo.id] : undefined;
  const text = draft.text ?? saved?.text ?? "";
  const point =
    draft.point !== undefined ? draft.point : (saved?.point ?? null);
  const size = draft.size ?? saved?.point?.size ?? DEFAULT_MAGNIFIER_SIZE;
  const part = draft.part ?? point !== null;

  const update = (patch: Draft) => {
    if (!photo) return;
    setDrafts((d) => ({ ...d, [photo.id]: { ...d[photo.id], ...patch } }));
  };

  // 書いたコメントを送る。空なら送らない（コメントなしとして進む）。前に送ったものを空にしたら消す。
  // 前に送ったものと同じなら送り直さない。一部分を選んでも虫眼鏡を置いていなければ、写真全体へのコメントにする
  const saveCurrent = () => {
    if (!photo) return;
    const parsed = CommentTextSchema.safeParse(text);
    if (!parsed.success) {
      if (text.trim() === "" && saved) {
        send({ type: "deleteComment", postId: photo.id });
      }
      return;
    }
    const sendPoint = part && point ? { x: point.x, y: point.y, size } : null;
    if (
      parsed.data === saved?.text &&
      sendPoint?.x === saved?.point?.x &&
      sendPoint?.y === saved?.point?.y &&
      sendPoint?.size === saved?.point?.size
    ) {
      return;
    }
    send({
      type: "comment",
      postId: photo.id,
      text: parsed.data,
      point: sendPoint,
    });
  };

  const next = () => {
    saveCurrent();
    if (finishing) send({ type: "finishCommenting" });
    else moveTo(i + 1);
  };

  // 書き直しをやめる。書いた分は送らずに、待ち画面に戻る
  const cancelRewrite = () => send({ type: "finishCommenting" });

  const back = () => {
    saveCurrent();
    moveTo(i - 1);
  };

  return (
    <Screen
      actions={
        <>
          {rewrite !== null ? (
            <button
              type="button"
              className="btn ghost back-button"
              onClick={cancelRewrite}
              disabled={!connected}
            >
              やめる
            </button>
          ) : (
            i > 0 && (
              <button
                type="button"
                className="btn ghost back-button"
                onClick={back}
              >
                戻る
              </button>
            )
          )}
          <button
            type="button"
            className="btn"
            onClick={next}
            disabled={
              !photo || !connected || isOverLimit(text, COMMENT_MAX_LENGTH)
            }
          >
            {finishing ? "書き終えた" : "次へ"}
          </button>
        </>
      }
    >
      <div className="screen-title">
        <h1>{question}</h1>
        <Countdown deadline={roomState?.deadline ?? null} />
      </div>
      {photo ? (
        <>
          <p className="counter">
            {i + 1} / {photos.length} 枚目
          </p>
          <RoomPhoto
            room={room}
            postId={photo.id}
            alt={`${i + 1} 枚目の写真`}
            className={part ? "fill picking" : "fill"}
            onPick={part ? (p) => update({ point: p }) : undefined}
            pickedPoint={point}
            // 指・カーソルは柄の先をつかみ、置く場所はレンズの真ん中にする（Discord のアイコンがある人は、虫眼鏡だけの絵）
            pickOffset={tipToLens(!!me?.avatarUrl, size)}
            pickLabel="写真の気になったところに虫眼鏡を置く"
          >
            {part &&
              (point ? (
                <Magnifier
                  point={{ x: point.x, y: point.y, size }}
                  avatar={me?.avatar}
                  avatarUrl={me?.avatarUrl}
                />
              ) : (
                <span className="pick-hint">気になったところを押そう</span>
              ))}
          </RoomPhoto>
          <div className="comment-field">
            {/* 写真全体／一部分の切り替えと、虫眼鏡の大きさ（一部分のときだけ）。
                スマホでは入力欄の見出しの上に、PC では見出しと同じ行の右端に置く（Commenting.css） */}
            <div className="comment-controls">
              {/* 選ばれているほうを押しても、もう一方に切り替える（2 つしかないので、押したら切り替わるほうが分かりやすい）。
                  ラジオボタンは、選ばれているものを押しても onChange が呼ばれないので、onClick で見る。
                  選ばれていないほうを押したときは onChange が切り替え、onClick は何もしない（そのときの part は押す前の値） */}
              <fieldset className="segmented" aria-label="コメントする場所">
                <label>
                  <input
                    type="radio"
                    name="comment-target"
                    checked={!part}
                    onChange={() => update({ part: false })}
                    onClick={() => {
                      if (!part) update({ part: true });
                    }}
                  />
                  <ImageIcon size={14} aria-hidden="true" />
                  写真全体
                </label>
                <label>
                  <input
                    type="radio"
                    name="comment-target"
                    checked={part}
                    onChange={() => update({ part: true })}
                    onClick={() => {
                      if (part) update({ part: false });
                    }}
                  />
                  <Search size={14} aria-hidden="true" />
                  一部分
                </label>
              </fieldset>
              {part && (
                <fieldset
                  className="segmented comment-magnifier-size"
                  aria-label="虫眼鏡の大きさ"
                >
                  <Search size={14} aria-hidden="true" />
                  {MAGNIFIER_SIZES.map((s) => (
                    <label key={s.value}>
                      <input
                        type="radio"
                        name="magnifier-size"
                        checked={size === s.value}
                        onChange={() => update({ size: s.value })}
                      />
                      {s.label}
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
            <label htmlFor="comment" className="field-label">
              {part && point
                ? "虫眼鏡のところを見て思ったこと"
                : "この写真を見て思ったこと"}
            </label>
            <LimitedTextarea
              // 写真を変えたら、入力欄も作り直す
              key={photo.id}
              id="comment"
              maxLength={COMMENT_MAX_LENGTH}
              placeholder="思ったことを書こう（書かずに進んでもよい）"
              value={text}
              onChange={(v) => update({ text: v })}
            />
            <p className="hint with-icon">
              <Lock size={14} aria-hidden="true" />
              全員が書き終えて開かれるまで、ほかの人には見えません
            </p>
          </div>
        </>
      ) : (
        <p className="placeholder">写真を読み込んでいます…</p>
      )}
    </Screen>
  );
}

function CommentingWait({
  room,
  roomState,
  connected,
  send,
  onRewrite,
}: Props & {
  roomState: RoomState;
  /** 「書き直す」を押した。i は写真の番号 */
  onRewrite: (i: number) => void;
}) {
  const me = roomState.players.find((p) => p.id === room.playerId);
  const isHost = me?.isHost ?? false;
  const ideahack = roomState.mode === "ideahack";
  return (
    <Screen
      actions={
        ideahack && isHost ? (
          <HostSkipButton
            someoneWorking={roomState.players.some((p) => !p.done)}
            confirmText="待たずに進むと、その人がまだ書いていない写真は、コメントなしになります。"
            onAdvance={() => send({ type: "advance", step: roomState.step })}
          />
        ) : undefined
      }
    >
      <div className="screen-title">
        <h1>書き終えました</h1>
        <Countdown deadline={roomState.deadline} />
      </div>
      <p className="lead">
        {ideahack
          ? "全員が書き終えるか、ホストが進めると、共有に進みます。"
          : "全員が書き終えるか、時間になると、共有に進みます。"}
      </p>
      {/* スマホでは、みんなの進み具合の下に破線を引き、その下に自分が書いたコメントを並べる（この画面はスクロールしてよい）。
          PC では、自分が書いたコメントを左、みんなの進み具合を右に並べる */}
      <div className="wait">
        <section className="card wait-side">
          <PlayerProgress roomState={roomState} me={room.playerId} />
        </section>
        <section className="wait-main my-comments">
          <h2 className="card-title">あなたが書いたコメント</h2>
          <ul className="my-comments-list">
            {roomState.photos.map((photo, i) => {
              const mine = roomState.myComments[photo.id];
              return (
                <li key={photo.id} className="my-comment">
                  <RoomPhoto
                    room={room}
                    postId={photo.id}
                    alt={`${i + 1} 枚目の写真`}
                    className="thumb"
                    zoomable={false}
                  >
                    {mine?.point && (
                      <Magnifier
                        point={mine.point}
                        avatar={me?.avatar}
                        avatarUrl={me?.avatarUrl}
                      />
                    )}
                  </RoomPhoto>
                  <div className="my-comment-body">
                    <div className="my-comment-label">
                      {i + 1} 枚目
                      {mine?.point && (
                        <span className="comment-pointed">
                          <Search size={11} aria-hidden="true" />
                          一部分
                        </span>
                      )}
                    </div>
                    {mine?.text ? (
                      mine.text
                    ) : (
                      <span className="my-comment-empty">コメントなし</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn ghost small my-comment-rewrite"
                    onClick={() => onRewrite(i)}
                    disabled={!connected}
                    aria-label={`${i + 1} 枚目のコメントを書き直す`}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    書き直す
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="hint with-icon">
            <Lock size={14} aria-hidden="true" />
            全員が書き終えて開かれるまで、ほかの人には見えません。
            {ideahack
              ? "共有に進むまでは、書き直せます。"
              : "時間内なら、書き直せます。"}
          </p>
        </section>
      </div>
    </Screen>
  );
}
