import {
  type CommentId,
  type CommentPoint,
  hasExclamations,
  type LeftPlayer,
  type Mode,
  type Phase,
  type Photo,
  type Player,
  type PlayerId,
  type PostId,
  type PromptStyle,
  type RevealCursor,
  type RoomId,
  type RoomState,
  type Watcher,
} from "@repo/shared";
import { commentsOnPhoto, leavesOnDisconnect, postingPlayerIds } from "./game";

/** SQLite に保存している参加者。トークンを含むので、このままクライアントに送らない */
export type PlayerRow = {
  id: PlayerId;
  token: string;
  name: string;
  isHost: boolean;
  /** アバターのイラストの番号 */
  avatar: number;
  /** Discord の部屋で、Discord のアイコンの URL。なければ null */
  avatarUrl: string | null;
};

/** ひっくり返し・結果のあいだに抜けた人（#149）。トークンは持たない（もう戻れない）ので、そのまま送ってよい */
export type LeftPlayerRow = LeftPlayer;

/** 投稿（写真 1 枚と撮った理由）。並び順は、サーバーがばらばらにした順 */
export type PostRow = {
  id: PostId;
  authorId: PlayerId;
  reason: string;
};

/** コメント。並び順は、書かれた順 */
export type CommentRow = {
  id: CommentId;
  postId: PostId;
  authorId: PlayerId;
  text: string;
  /** 写真の一部分へのコメントなら、虫眼鏡を置いた場所 */
  point: CommentPoint | null;
  /** 「！」をつけた人。誰がつけたかは送らない */
  exclaimedBy: readonly PlayerId[];
};

/** reveal でいまどこまで開いたか（totalComments は roomStateFor が数える） */
export type RevealProgress = Omit<RevealCursor, "totalComments">;

/** 部屋の Durable Object が持っている、部屋の状態のもと */
export type RoomData = {
  roomId: RoomId;
  phase: Phase;
  mode: Mode;
  promptStyle: PromptStyle;
  /** ホストが書いたお題。lobby のホストにだけ送る */
  customPrompt: string;
  /** ゲームのあいだのお題。始めたときに決める。お題を出さないときは null */
  prompt: string | null;
  /** 参加した順 */
  players: PlayerRow[];
  /** ひっくり返し・結果のあいだに抜けた人。写真とコメントを残すので、撮った人・書いた人として出す */
  leftPlayers: LeftPlayerRow[];
  /** 観戦している人。観戦を始めた順 */
  watchers: readonly Watcher[];
  /** いま WebSocket がつながっている参加者 */
  connectedIds: ReadonlySet<PlayerId>;
  step: number;
  deadline: number | null;
  /** 撮った理由まで投稿し終えた投稿（写真だけの投稿は入れない）。並び順は見せる順 */
  posts: PostRow[];
  comments: CommentRow[];
  /** posting で、投稿し終えたあとに「選び直す」を押し、投稿し直している参加者（終えていないことにする） */
  postingEditingIds: ReadonlySet<PlayerId>;
  /** commenting で、最後の写真で「次へ」を押した参加者 */
  commentingDoneIds: ReadonlySet<PlayerId>;
  /** commenting で、参加者がいまコメントを書いている写真。まだ知らせが届いていない人は入れない */
  commentingPhotos: ReadonlyMap<PlayerId, PostId>;
  /** reveal（いまの写真）と result（「もう一度」）で、「準備OK」を押した参加者 */
  readyIds: ReadonlySet<PlayerId>;
  /** reveal のときだけ入れる */
  reveal: RevealProgress | null;
  /** result で、ホストが「もう一度」を選び、みんなの「準備OK」を待っているか */
  awaitingNextGame: boolean;
  /** Discord の部屋の設定。Web 版の部屋では null */
  discord: RoomState["discord"];
};

/**
 * viewerId の人に送る部屋の状態を作る。CLAUDE.md の「判断の基準」の実装上のルールを、ここで守る。
 * - トークンは誰にも送らない
 * - 撮った理由と投稿者は、reveal でひっくり返すまで、投稿した本人以外に送らない
 * - コメントは、reveal で開かれるまで、書いた本人以外に送らない
 * - 「！」は、数と、自分がつけたかだけを送る。誰がつけたかは送らない
 * - 自分の写真は、自分の commenting には出さない（アイデアハックでは、ホストの写真 1 枚に、ホストもコメントするので出す）
 * - ホストが書いたお題は、lobby ではホストにだけ送る（ほかの人には posting で初めて見せる）
 * viewerId が参加者でなければ、観戦している人として作る。
 * 観戦している人には、写真は reveal と result のあいだだけ送る（みんなの進み具合は、ほかのフェーズでも送る）
 */
export function roomStateFor(viewerId: PlayerId, room: RoomData): RoomState {
  const watching = !room.players.some((p) => p.id === viewerId);
  const myPost = room.posts.find((p) => p.authorId === viewerId) ?? null;
  const viewerIsHost = room.players.some((p) => p.id === viewerId && p.isHost);
  return {
    roomId: room.roomId,
    phase: room.phase,
    watching,
    watchers: room.watchers
      .filter((w) => room.phase === "lobby" || w.id === viewerId)
      .map((w) => ({
        id: w.id,
        name: w.name,
        avatarUrl: w.avatarUrl,
        waiting: w.waiting,
      })),
    discord: room.discord,
    mode: room.mode,
    promptStyle: room.promptStyle,
    customPrompt:
      room.phase === "lobby" && viewerIsHost ? room.customPrompt : null,
    prompt: room.phase === "lobby" ? null : room.prompt,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      avatar: p.avatar,
      avatarUrl: p.avatarUrl,
      // 待機とふりかえりでは「切断中」を出さない（切れたままなら、少し待ってから退出したことにする）
      connected: leavesOnDisconnect(room.phase) || room.connectedIds.has(p.id),
      done: isDone(room, p.id),
      commentingPhoto: commentingPhotoOf(room, p.id),
    })),
    leftPlayers: room.leftPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      avatarUrl: p.avatarUrl,
    })),
    step: room.step,
    deadline: room.deadline,
    myPost: myPost && { id: myPost.id, reason: myPost.reason },
    photos:
      watching && room.phase !== "reveal" && room.phase !== "result"
        ? []
        : photosFor(viewerId, room),
    myComments:
      room.phase === "commenting"
        ? Object.fromEntries(
            room.comments
              .filter((c) => c.authorId === viewerId)
              .map((c) => [c.postId, { text: c.text, point: c.point }]),
          )
        : {},
    reveal:
      room.phase === "reveal" && room.reveal
        ? {
            ...room.reveal,
            totalComments: commentsOf(
              room,
              room.posts[room.reveal.photoIndex]?.id,
            ).length,
          }
        : null,
    awaitingNextGame: room.phase === "result" && room.awaitingNextGame,
  };
}

function isDone(room: RoomData, playerId: PlayerId): boolean {
  switch (room.phase) {
    case "posting":
      // 写真を出さない人（アイデアハックのホスト以外）は、はじめから終えたことにする
      if (!postingPlayerIds(room.mode, room.players).includes(playerId)) {
        return true;
      }
      return (
        room.posts.some((p) => p.authorId === playerId) &&
        !room.postingEditingIds.has(playerId)
      );
    case "commenting":
      return room.commentingDoneIds.has(playerId);
    case "reveal":
    case "result":
      return room.readyIds.has(playerId);
    default:
      return false;
  }
}

/** commenting で、playerId の人がいま何枚目を書いているか。書き終えた人と、ほかのフェーズでは null */
function commentingPhotoOf(
  room: RoomData,
  playerId: PlayerId,
): Player["commentingPhoto"] {
  if (room.phase !== "commenting" || isDone(room, playerId)) return null;
  const photos = room.posts.filter((p) =>
    commentsOnPhoto(room.mode, p.authorId, playerId),
  );
  if (photos.length === 0) return null;
  // 知らせが届く前と、見ていた写真が消えたとき（撮った人が抜けた）は、知らせが届くまで 1 枚目にする
  const index = photos.findIndex(
    (p) => p.id === room.commentingPhotos.get(playerId),
  );
  return { number: Math.max(0, index) + 1, total: photos.length };
}

function commentsOf(
  room: Pick<RoomData, "comments">,
  postId: PostId | undefined,
) {
  return room.comments.filter((c) => c.postId === postId);
}

/**
 * 結果で見せる順に並べる。「！」の多い順で、同じ数なら元の順（開いた順）のまま。
 * 「！」のないモードでは、どれも 0 なので元の順のまま
 */
export function sortByExclamations(
  comments: readonly CommentRow[],
): CommentRow[] {
  return [...comments].sort(
    (a, b) => b.exclaimedBy.length - a.exclaimedBy.length,
  );
}

/**
 * playerId の人が、このコメントに「！」をつけたり取り消したりできるか。
 * カジュアルの reveal で、全部のコメントを開き終えた（「みんなのコメントへ」を押した）写真の、ほかの人のコメントだけ。
 * 押すのと同時に次の写真に進んでも捨てないよう、前の写真のコメントにもつけられる
 */
export function canExclaim(
  playerId: PlayerId,
  commentId: CommentId,
  room: Pick<RoomData, "phase" | "mode" | "posts" | "comments" | "reveal">,
): boolean {
  if (room.phase !== "reveal" || !room.reveal || !hasExclamations(room.mode)) {
    return false;
  }
  const comment = room.comments.find((c) => c.id === commentId);
  if (!comment || comment.authorId === playerId) return false;
  const { photoIndex, awaitingReady } = room.reveal;
  const postIndex = room.posts.findIndex((p) => p.id === comment.postId);
  if (postIndex < 0) return false;
  return postIndex < photoIndex || (postIndex === photoIndex && awaitingReady);
}

/** 何も明かしていない写真。自分の写真なら、投稿者と撮った理由だけは入れる */
function hiddenPhoto(viewerId: PlayerId, post: PostRow): Photo {
  const mine = post.authorId === viewerId;
  return {
    id: post.id,
    authorId: mine ? post.authorId : null,
    reason: mine ? post.reason : null,
    comments: [],
  };
}

/** 開いたところまで明かした写真 */
function revealedPhoto(
  viewerId: PlayerId,
  room: RoomData,
  post: PostRow,
  openedComments: number,
  reasonRevealed: boolean,
): Photo {
  const photo = hiddenPhoto(viewerId, post);
  const comments = commentsOf(room, post.id).slice(0, openedComments);
  const inResult = room.phase === "result";
  return {
    ...photo,
    authorId: reasonRevealed ? post.authorId : photo.authorId,
    reason: reasonRevealed ? post.reason : photo.reason,
    comments: (inResult ? sortByExclamations(comments) : comments).map((c) => ({
      id: c.id,
      authorId: c.authorId,
      text: c.text,
      point: c.point,
      exclaimed: c.exclaimedBy.includes(viewerId),
      exclamations: hasExclamations(room.mode) ? c.exclaimedBy.length : null,
    })),
  };
}

function photosFor(viewerId: PlayerId, room: RoomData): Photo[] {
  switch (room.phase) {
    case "lobby":
    case "posting":
      // ほかの人の写真は、commenting まで送らない
      return [];
    case "commenting":
      // ふつうは自分の写真を除く。アイデアハックでは、撮った人（ホスト）も自分の写真にコメントする
      return room.posts
        .filter((p) => commentsOnPhoto(room.mode, p.authorId, viewerId))
        .map((p) => hiddenPhoto(viewerId, p));
    case "reveal": {
      const cursor = room.reveal;
      return room.posts.map((post, i) => {
        if (!cursor || i > cursor.photoIndex)
          return hiddenPhoto(viewerId, post);
        if (i < cursor.photoIndex) {
          return revealedPhoto(
            viewerId,
            room,
            post,
            Number.POSITIVE_INFINITY,
            true,
          );
        }
        return revealedPhoto(
          viewerId,
          room,
          post,
          cursor.openedComments,
          cursor.reasonRevealed,
        );
      });
    }
    case "result":
      return room.posts.map((post) =>
        revealedPhoto(viewerId, room, post, Number.POSITIVE_INFINITY, true),
      );
  }
}
