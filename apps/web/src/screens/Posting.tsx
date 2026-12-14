import {
  type ClientMessage,
  NO_PROMPT_TEXT,
  type PlayerId,
  postsToDiscordChannel,
  REASON_MAX_LENGTH,
  ReasonTextSchema,
  type RoomState,
} from "@repo/shared";
import { ImageIcon, Lock, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, uploadPhoto } from "../api";
import { isOverLimit, LimitedTextarea } from "../form/LimitedTextarea";
import { Screen } from "../layout/Screen";
import { PhotoPicker } from "../photo/PhotoPicker";
import type { ProcessedPhoto } from "../photo/processPhoto";
import { RoomPhoto } from "../photo/RoomPhoto";
import type { Room } from "../room";
import { Countdown } from "./Countdown";
import { HostSkipButton } from "./HostSkipButton";
import { PlayerProgress } from "./PlayerProgress";
import "./Posting.css";
import "./wait.css";

type Props = {
  room: Room;
  roomState: RoomState | null;
  /** いまサーバーとつながっているか */
  connected: boolean;
  /** 撮影のお題。お題なしなら null */
  prompt: string | null;
  send: (message: ClientMessage) => void;
};

/**
 * 文を書く欄の例文の候補。画面を開いたときに 1 つ選ぶ。
 * 人によって違う例文が出るので、書き方が 1 つに寄りにくい。理由の形（〜から）にせず、○○ を埋めればどんな写真にも使える型にする
 */
const PLACEHOLDERS = ["○○が○○に見えた！", "○○に注目した！"] as const;

/**
 * 投稿（posting）。写真 1 枚と「本人のコメント」を出す。出し終えたら、みんなを待つ。
 * 待っているあいだは「選び直す」で、写真とコメントを選び直せる（投稿し直すまで、終えていないことになる）
 */
export function Posting(props: Props) {
  const { room, roomState, send } = props;
  const me = roomState?.players.find((p) => p.id === room.playerId);
  const waiting = !!roomState?.myPost && !!me?.done;
  // アイデアハックでは、写真を出すのはホストだけ。ほかの人は、ホストが投稿するのを待つ
  if (roomState?.mode === "ideahack" && me && !me.isHost) {
    return <PostingHostWait roomState={roomState} me={room.playerId} />;
  }
  return (
    <>
      {/* 選び直すときに、選んだ写真（切り抜く前の写真も）と書いたコメントが残るよう、待っているあいだも消さずに隠す */}
      <PostingForm {...props} hidden={waiting} />
      {waiting && roomState && (
        <PostingWait
          {...props}
          roomState={roomState}
          // 終えていないことに戻すと、サーバーから届く状態で投稿の画面に切り替わる
          onRepost={() => send({ type: "resumePosting" })}
        />
      )}
    </>
  );
}

/** 写真のアップロードの様子 */
type Upload =
  | { status: "uploading"; done: Promise<boolean> }
  | { status: "done" }
  | { status: "error"; message: string; blob: Blob };

function PostingForm({
  room,
  roomState,
  connected,
  prompt,
  send,
  hidden,
}: Props & {
  /** 待ち画面を出しているあいだ、隠す */
  hidden: boolean;
}) {
  const [photo, setPhoto] = useState<ProcessedPhoto | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [reason, setReason] = useState("");
  const [waiting, setWaiting] = useState(false);
  // 書いているあいだは変わらないよう、開いたときに 1 回だけ選ぶ
  const [placeholder] = useState(
    () => PLACEHOLDERS[Math.floor(Math.random() * PLACEHOLDERS.length)],
  );
  // 写真を選び直したら、前のアップロードの結果は画面に出さない
  const uploadIdRef = useRef(0);
  // 前のアップロードが終わってから次を送る（あとから選んだ写真が、サーバーに最後に届くように）
  const lastUploadRef = useRef<Promise<unknown>>(Promise.resolve());
  // 投稿し終えて「選び直す」を押したとき、前の投稿（サーバーにある写真とコメント）
  const myPost = roomState?.myPost ?? null;
  const repost = !hidden && myPost !== null;
  // 読み込み直したあとで選び直すときは、手元にコメントがないので、前に投稿したコメントを入れておく
  const myReason = myPost?.reason ?? null;
  useEffect(() => {
    if (repost && myReason !== null)
      setReason((r) => (r === "" ? myReason : r));
  }, [repost, myReason]);

  // 写真は選んだらすぐ送っておき、撮った理由を書いているあいだに送り終える
  const startUpload = (blob: Blob) => {
    const id = ++uploadIdRef.current;
    const done = lastUploadRef.current
      .catch(() => {})
      .then(() => uploadPhoto(room, blob))
      .then(
        () => {
          if (id === uploadIdRef.current) setUpload({ status: "done" });
          return true;
        },
        (e: unknown) => {
          if (id === uploadIdRef.current) {
            setUpload({
              status: "error",
              message:
                e instanceof ApiError
                  ? e.message
                  : "写真を送れませんでした。もう一度試してください。",
              blob,
            });
          }
          return false;
        },
      );
    lastUploadRef.current = done;
    setUpload({ status: "uploading", done });
  };

  const submit = async () => {
    const parsed = ReasonTextSchema.safeParse(reason);
    if (!parsed.success) return;
    // 選び直すときに写真を選ばなければ、サーバーにある前の写真のまま投稿し直す
    if (!upload && repost) {
      send({ type: "post", reason: parsed.data });
      return;
    }
    if (!upload || upload.status === "error") return;
    setWaiting(true);
    const ok = upload.status === "done" || (await upload.done);
    setWaiting(false);
    // 部屋の状態に自分の投稿（myPost）が入ったら、待ち画面に変わる
    if (ok) send({ type: "post", reason: parsed.data });
  };

  const canSubmit =
    (photo !== null || repost) &&
    upload?.status !== "error" &&
    ReasonTextSchema.safeParse(reason).success &&
    connected &&
    !waiting;

  return (
    <Screen
      hidden={hidden}
      actions={
        <button
          type="button"
          className="btn posting-submit"
          onClick={() => void submit()}
          disabled={!canSubmit || isOverLimit(reason, REASON_MAX_LENGTH)}
        >
          {waiting ? "写真を送っています…" : "投稿する"}
        </button>
      }
    >
      <div className="screen-title posting-column">
        <h1>みんなのコメントから新しいミカタを見つけよう</h1>
        <Countdown deadline={roomState?.deadline ?? null} />
      </div>
      {/* お題なしでも、「なんでも」と出す（お題の演出と同じ） */}
      <p className="posting-prompt posting-column">
        <span className="posting-prompt-label">お題</span>
        {prompt ?? NO_PROMPT_TEXT}
      </p>
      {/* 読み込み直したあとで選び直すとき（手元に写真がないとき）は、いま投稿している写真を出す */}
      {repost && photo === null && myPost && (
        <div className="posting-column posting-current">
          <RoomPhoto
            room={room}
            postId={myPost.id}
            alt="いま投稿している写真"
            className="small"
          />
          <p className="hint">
            新しい写真を選ばなければ、この写真のまま投稿します
          </p>
        </div>
      )}
      <PhotoPicker
        inactive={hidden}
        onChange={(p) => {
          setPhoto(p);
          startUpload(p.blob);
        }}
      />
      {upload?.status === "error" && (
        <div className="upload-error posting-column" role="alert">
          <p className="error">{upload.message}</p>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => startUpload(upload.blob)}
          >
            もう一度送る
          </button>
        </div>
      )}
      <div className="posting-column">
        <label htmlFor="reason" className="field-label">
          写真についてなんでも書いてみよう
        </label>
        <LimitedTextarea
          id="reason"
          maxLength={REASON_MAX_LENGTH}
          placeholder={`例: ${placeholder}`}
          value={reason}
          onChange={setReason}
        />
        <p className="hint with-icon">
          <Lock size={14} aria-hidden="true" />
          書いたことは、共有まであなた以外には見えません
        </p>
        {/* Discord の部屋で、ホストが「チャットに写真とコメントを残す」をオンにしていて、Bot が送れるとき */}
        {roomState?.discord && postsToDiscordChannel(roomState.discord) && (
          <p className="hint with-icon">
            <Send size={14} aria-hidden="true" />
            ふりかえりに進んだら、写真とコメントは VC のチャットにも残ります
          </p>
        )}
      </div>
    </Screen>
  );
}

/** アイデアハックで、ホストが写真を選ぶのを待つ（ホスト以外の人の画面） */
function PostingHostWait({
  roomState,
  me,
}: {
  roomState: RoomState;
  /** 自分の参加者 ID */
  me: PlayerId;
}) {
  return (
    <Screen>
      <div className="screen-title">
        <h1>ホストが写真を選んでいます</h1>
      </div>
      <p className="lead">
        ホストが写真を投稿したら、その写真にみんなでコメントします。
      </p>
      <section className="card">
        <PlayerProgress
          players={roomState.players.filter((p) => p.isHost)}
          me={me}
          doneLabel="投稿済み"
          workingLabel="考え中…"
        />
      </section>
    </Screen>
  );
}

function PostingWait({
  room,
  roomState,
  connected,
  send,
  onRepost,
}: Props & {
  roomState: RoomState;
  /** 「選び直す」を押した */
  onRepost: () => void;
}) {
  const myPost = roomState.myPost;
  const isHost = roomState.players.some(
    (p) => p.id === room.playerId && p.isHost,
  );
  const ideahack = roomState.mode === "ideahack";
  return (
    <Screen
      actions={
        ideahack && isHost ? (
          <HostSkipButton
            someoneWorking={roomState.players.some((p) => !p.done)}
            confirmText="待たずに進むと、その人の写真は出ません。"
            onAdvance={() => send({ type: "advance", step: roomState.step })}
          />
        ) : undefined
      }
    >
      <div className="screen-title">
        <h1>投稿しました</h1>
        <Countdown deadline={roomState.deadline} />
      </div>
      <p className="lead">
        {ideahack
          ? "全員がそろうか、ホストが進めると、コメントに進みます。"
          : "全員がそろうか、時間になると、コメントに進みます。"}
      </p>
      {/* PC では、自分の写真を左、みんなの進み具合を右に並べる */}
      <div className="wait">
        {myPost && (
          <div className="wait-main">
            <RoomPhoto
              room={room}
              postId={myPost.id}
              alt="あなたの写真"
              className="small"
            />
            <p className="hint with-icon">
              <Lock size={14} aria-hidden="true" />
              あなたのコメント: {myPost.reason}
            </p>
            <button
              type="button"
              className="btn ghost small photo-action posting-repost"
              onClick={onRepost}
              disabled={!connected}
            >
              <ImageIcon size={16} aria-hidden="true" />
              写真とコメントを選び直す
            </button>
          </div>
        )}
        <section className="card wait-side">
          <PlayerProgress
            players={roomState.players}
            me={room.playerId}
            doneLabel="投稿済み"
            workingLabel="考え中…"
          />
        </section>
      </div>
    </Screen>
  );
}
