import { DurableObject } from "cloudflare:workers";
import {
  acceptReaction,
  acceptWithin,
  type ClientId,
  type ClientMessage,
  ClientMessageSchema,
  CloseCode,
  type CommentId,
  type CommentPoint,
  DEFAULT_MAGNIFIER_SIZE,
  DEFAULT_PROMPT_STYLE,
  type DeviceInfo,
  DISCORD_ROOM_CAPACITY,
  type DiscordBotPermissions,
  DiscordBotPermissionsSchema,
  hasEnoughPlayers,
  type JoinResponse,
  MagnifierSizeSchema,
  MIN_PLAYERS,
  type Mode,
  type Phase,
  type PlayerId,
  type PlayerName,
  type PostId,
  type PromptStyle,
  postsToDiscordChannel,
  type ReactionKind,
  ROOM_CAPACITY,
  type RoomId,
  type ServerMessage,
  type SessionToken,
  showsPromptIntro,
} from "@repo/shared";
import {
  activityCheckTime,
  cleanupTime,
  disconnectLeaveTime,
  earliest,
  roomPhotoPrefix,
} from "./cleanup";
import {
  discordConfig,
  fetchActivityInstance,
  fetchBotInGuild,
  fetchBotPermissions,
  type ResultPostPhoto,
} from "./discord";
import {
  abortsAfterPosterLeaves,
  canUploadPhoto,
  closesAfterLeave,
  commentingDeadline,
  commentsOnPhoto,
  endsAfterLeave,
  everyoneDone,
  hasTimeLimit,
  isSinglePhotoMode,
  keepsLeaverContributions,
  leavesOnDisconnect,
  nextHost,
  nextPhotoProgress,
  nextRevealProgress,
  photosToComment,
  pickAvatar,
  pickDiscordAvatar,
  pickPrompt,
  playAgainPrompt,
  postingDeadline,
  postingPlayerIds,
  shuffle,
  watchersToPromote,
} from "./game";
import { canViewPhoto, newPhotoKey } from "./photo";
import {
  DISCORD_BOT_CHECK_INTERVAL_MS,
  DM_IMAGES_LIMIT_PER_MINUTE,
  MESSAGE_LIMIT,
  MESSAGE_MAX_LENGTH,
  MESSAGE_WINDOW_MS,
  PENDING_CONNECTIONS_MAX,
  PHOTO_UPLOAD_LIMIT_PER_MINUTE,
  RESULT_IMAGES_LIMIT_PER_MINUTE,
} from "./roomConfig";
import {
  type CommentRow,
  canExclaim,
  type LeftPlayerRow,
  type PlayerRow,
  type PostRow,
  type RevealProgress,
  type RoomData,
  roomStateFor,
  sortByExclamations,
} from "./roomState";
import { sendTelemetry, telemetryHashKey } from "./telemetry";

/**
 * WebSocket の attachment（2KB まで）。hello の前は、つないだ時刻を入れておき、hello のあとは参加者 ID と、統計に使う端末の情報を入れる。
 * 観戦している人も、ここに観戦者の ID を入れる（参加と観戦を切り替えても、ID は変わらない）
 */
type Attachment =
  | { connectedAt: number }
  | { playerId: PlayerId; device?: DeviceInfo };

/** 参加できなかったときの理由。banned は、ホストが「このルームでの再参加を許可しない」でキックした人 */
export type JoinFailure = "full" | "started" | "banned";

export type JoinResult =
  | { ok: true; value: JoinResponse }
  | { ok: false; reason: JoinFailure };

/** Discord の部屋に入るときに、Worker（index.ts）が Discord に確かめてから渡すもの */
export type DiscordJoinInput = {
  /** Discord のユーザー ID。同じ人が開き直したら、同じ参加者に戻すのに使う */
  discordUserId: string;
  /** アクティビティのインスタンス。接続が切れた人が、まだアクティビティを開いているかを Discord に聞くのに使う */
  instanceId: string;
  /** 参加者の名前（サーバーニックネームなどを、名前の上限までにしたもの） */
  name: PlayerName;
  avatarUrl: string | null;
  /** アクティビティを開いたチャンネル（VC。DM・グループ DM の通話も） */
  channelId: string;
  /** アクティビティを開いたサーバー。DM・グループ DM の通話では null */
  guildId: string | null;
  /** VC のチャットに投稿できる場所か（サーバーのチャンネルなら true） */
  canPost: boolean;
};

/** Discord の部屋の設定。Web 版の部屋では null */
type DiscordRoomInfo = {
  channelId: string;
  /** アクティビティのインスタンス。この列を足す前に作った部屋では null */
  instanceId: string | null;
  /** 接続が切れた人が、まだアクティビティを開いているかを、最後に Discord に聞いた時刻 */
  activityCheckedAt: number | null;
  guildId: string | null;
  canPost: boolean;
  /** 本人のコメントをひっくり返したときに、VC のチャットに送るか */
  postToChannel: boolean;
  /** Bot がサーバーに入っているか。まだ確かめていない・確かめられなかったときは null */
  botInGuild: boolean | null;
  /** Bot の、アクティビティを開いたチャンネルでの権限。サーバーに入っていない・まだ確かめていないときは null */
  botPermissions: DiscordBotPermissions | null;
};

export type LeaveResult = "ok" | "invalid";

/** 写真のアップロードの結果。invalid はトークンが正しくない、closed は posting ではない */
export type UploadPhotoResult =
  | { ok: true; postId: PostId }
  | { ok: false; reason: "invalid" | "closed" };

/** 写真や結果の画像の本文を読む前に、送ってよい人か確かめた結果。tooMany は、続けて送りすぎている */
export type UploadCheck = "ok" | "invalid" | "closed" | "tooMany";

/**
 * 結果の写真を VC のチャットに送ってよいか確かめた結果（claimResultPost）。
 * invalid はトークンが正しくない、closed はいまは送れない（ホストでない・結果でない・オフ・もう送った など）、
 * mismatch は送ってきた画像が、ゲームに出た写真とちょうど同じでない
 */
export type ClaimResultPostResult =
  | {
      ok: true;
      channelId: string;
      prompt: string | null;
      /** ひっくり返した順。画像は、postId の写真のものを添える */
      photos: (ResultPostPhoto & { postId: PostId })[];
    }
  | { ok: false; reason: "invalid" | "closed" | "mismatch" };

/** 画像を DM に送ってよいか確かめた結果（checkDmImage）。送る相手は、いつも頼んだ本人 */
export type DmImageCheck =
  | { ok: true; discordUserId: string; botInGuild: boolean | null }
  | { ok: false; reason: Exclude<UploadCheck, "ok"> };

/** 写真を探した結果。見せてはいけない写真は、あるかどうかも教えず notFound にする */
export type FindPhotoResult =
  | { ok: true; key: string }
  | { ok: false; reason: "invalid" | "notFound" };

/**
 * 送りすぎなどで接続を閉じるときの番号（RFC 6455 の「決まりに合わない」）。
 * CloseCode のものと違い、画面は部屋から出ずにつなぎ直すので、まちがって閉じてもゲームに戻れる
 */
const WS_POLICY_VIOLATION = 1008;

/** 受け取ったメッセージを、JSON として読んでから Zod で確かめる。長すぎるものは、読まずに null */
function parseClientMessage(
  message: string | ArrayBuffer,
): ClientMessage | null {
  if (typeof message !== "string" || message.length > MESSAGE_MAX_LENGTH) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return null;
  }
  const result = ClientMessageSchema.safeParse(json);
  return result.success ? result.data : null;
}

function send(ws: WebSocket, message: ServerMessage) {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // 切れかけの接続に送れなくても、ほかの人には配る
  }
}

function attachmentOf(ws: WebSocket): Attachment | null {
  return (ws.deserializeAttachment() as Attachment | null) ?? null;
}

/** この接続の参加者（か観戦者）の ID。まだ hello を送っていなければ null */
function playerIdOf(ws: WebSocket): PlayerId | null {
  const attachment = attachmentOf(ws);
  return attachment && "playerId" in attachment ? attachment.playerId : null;
}

/** 推測できないトークン（32 バイトの乱数を 16 進数にしたもの） */
function randomToken(): SessionToken {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 前に作った部屋（デプロイ済みの部屋）のテーブルに、あとから足した列がなければ足す */
function addColumnIfMissing(
  sql: SqlStorage,
  table: string,
  column: string,
  definition: string,
) {
  const columns = sql
    .exec<{ name: string }>(`PRAGMA table_info(${table})`)
    .toArray();
  if (!columns.some((c) => c.name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/** みんなの「準備OK」を待っているか。reveal で全部のコメントを開いたあとと、result で「もう一度」を選んだあと */
function isAwaitingReady(room: RoomInfo): boolean {
  return (
    (room.phase === "reveal" && room.reveal.awaitingReady) ||
    (room.phase === "result" && room.awaitingNextGame)
  );
}

/** 部屋の 1 行 */
type RoomInfo = {
  roomId: RoomId;
  phase: Phase;
  mode: Mode;
  promptStyle: PromptStyle;
  /** ホストが書いたお題（書きかけのことも、空のこともある） */
  customPrompt: string;
  /** ゲームのあいだのお題。始めたときに決める。lobby と、お題を出さないときは null */
  prompt: string | null;
  step: number;
  deadline: number | null;
  reveal: RevealProgress;
  /** result になった時刻。result になるまでは null */
  resultAt: number | null;
  /** result で、ホストが「もう一度」を選び、みんなの「準備OK」を待っているか */
  awaitingNextGame: boolean;
  /** 次のゲームのお題。awaitingNextGame のあいだだけ使う。始まるまで誰にも送らない */
  nextPrompt: string | null;
  /** 部屋の全員の接続が切れた時刻。だれかがつながっていれば null */
  emptySince: number | null;
  discord: DiscordRoomInfo | null;
  /** いまの結果を、VC のチャットに送ったか（送ろうとしたか）。フェーズが変わると false に戻す */
  resultPosted: boolean;
};

type RoomRow = {
  room_id: string;
  phase: string;
  mode: string;
  prompt_style: string;
  custom_prompt: string;
  prompt: string | null;
  step: number;
  deadline: number | null;
  reveal_photo_index: number;
  reveal_opened: number;
  reveal_reason_revealed: number;
  reveal_awaiting_ready: number;
  result_at: number | null;
  empty_since: number | null;
  discord: number;
  discord_channel_id: string | null;
  discord_instance_id: string | null;
  discord_activity_checked_at: number | null;
  discord_guild_id: string | null;
  discord_can_post: number;
  channel_post: number;
  discord_bot_in_guild: number | null;
  discord_bot_permissions: string | null;
  result_posted: number;
  awaiting_next_game: number;
  next_prompt: string | null;
};
type PlayerSqlRow = {
  id: string;
  token: string;
  name: string;
  is_host: number;
  avatar: number;
  avatar_url: string | null;
};
/**
 * 観戦している人（待機画面で「観戦に移動」を押した人と、Discord でゲームの途中に開いた人・部屋がいっぱいで入れなかった人）
 */
type WatcherRow = {
  id: PlayerId;
  token: string;
  name: string;
  /** 前に参加していたときのアバター。参加に戻るときに、空いていれば同じものにする。なければ null */
  avatar: number | null;
  avatarUrl: string | null;
  discordUserId: string | null;
  clientId: string | null;
  /** 参加を希望した時刻。希望していなければ（自分で観戦に移った人）null */
  waitingSince: number | null;
};
/** つながっている接続。watching は観戦している人の接続 */
type Connection = { ws: WebSocket; playerId: PlayerId; watching: boolean };
type PostSqlRow = {
  author_id: string;
  photo_key: string;
  reason: string | null;
};

/**
 * 1 つの部屋。参加者と、参加者の WebSocket 接続を持つ。
 * WebSocket は Hibernation API（ctx.acceptWebSocket）で受け付けるので、
 * 誰も話していないあいだは Durable Object がメモリから降りても接続は切れない。
 * そのため状態はメモリに置かず、部屋と参加者は SQLite に、接続ごとの参加者 ID は attachment に置く。
 */
export class Room extends DurableObject<Env> {
  /**
   * 参加者ごとの、1 秒以内に送ったリアクションの時刻。連打の回数を数えるだけなので、メモリに置く
   * （CLAUDE.md の「状態はメモリに置かない」の例外。Hibernation で消えても、回数が 0 に戻るだけ）
   */
  private reactionHistory = new Map<PlayerId, number[]>();

  /** 参加者（か観戦者）ごとの、メッセージ・写真・結果の画像を送った時刻。上と同じく、送りすぎを止めるために数えるだけ */
  private messageHistory = new Map<PlayerId, number[]>();
  private uploadHistory = new Map<PlayerId, number[]>();
  private resultImagesHistory = new Map<PlayerId, number[]>();
  private dmImagesHistory = new Map<PlayerId, number[]>();

  /**
   * 後片付けで部屋のデータを消したあとか。消したあとに届いた接続の終わりなどで、
   * 消えたテーブルを読まないようにする。メモリから降りても、もう誰もこの部屋に来ないので困らない
   */
  private deleted = false;

  /**
   * Bot がサーバーに入っているかを、最後に確かめた時刻。Discord の API に送りすぎないためだけなので、メモリに置く
   * （Hibernation で消えても、次の確かめ直しが少し早くなるだけ）
   */
  private botCheckedAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      // 部屋は 1 行だけ。
      // step は部屋の状態が進んだ回数、deadline はいまのフェーズの締め切り（UNIX 時間のミリ秒。なければ NULL）、
      // reveal_* は reveal でいまどこまで開いたか。
      // result_at と empty_since は後片付けの時刻を決めるのに使う（result になった時刻と、全員の接続が切れた時刻）。
      // prompt_style はお題の出し方（はじめはカジュアルの出し方の none）、custom_prompt はホストが書いたお題、
      // prompt はゲームのあいだのお題（始めたときに決める。再接続しても同じお題を出すために保存する）
      sql.exec(
        `CREATE TABLE IF NOT EXISTS room (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          room_id TEXT NOT NULL,
          phase TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'casual',
          prompt_style TEXT NOT NULL DEFAULT 'none',
          custom_prompt TEXT NOT NULL DEFAULT '',
          prompt TEXT,
          step INTEGER NOT NULL DEFAULT 0,
          deadline INTEGER,
          reveal_photo_index INTEGER NOT NULL DEFAULT 0,
          reveal_opened INTEGER NOT NULL DEFAULT 0,
          reveal_reason_revealed INTEGER NOT NULL DEFAULT 0,
          reveal_awaiting_ready INTEGER NOT NULL DEFAULT 0,
          result_at INTEGER,
          empty_since INTEGER
        )`,
      );
      addColumnIfMissing(sql, "room", "mode", "TEXT NOT NULL DEFAULT 'casual'");
      addColumnIfMissing(sql, "room", "step", "INTEGER NOT NULL DEFAULT 0");
      addColumnIfMissing(sql, "room", "deadline", "INTEGER");
      for (const column of [
        "reveal_photo_index",
        "reveal_opened",
        "reveal_reason_revealed",
        "reveal_awaiting_ready",
      ]) {
        addColumnIfMissing(sql, "room", column, "INTEGER NOT NULL DEFAULT 0");
      }
      addColumnIfMissing(sql, "room", "result_at", "INTEGER");
      addColumnIfMissing(sql, "room", "empty_since", "INTEGER");
      addColumnIfMissing(
        sql,
        "room",
        "prompt_style",
        "TEXT NOT NULL DEFAULT 'none'",
      );
      addColumnIfMissing(
        sql,
        "room",
        "custom_prompt",
        "TEXT NOT NULL DEFAULT ''",
      );
      addColumnIfMissing(sql, "room", "prompt", "TEXT");
      // Discord の部屋の設定。discord は Discord の部屋か（1）、discord_channel_id はアクティビティを開いたチャンネル、
      // discord_can_post はそのチャンネル（VC のチャット）に投稿できる場所か、
      // channel_post は本人のコメントをひっくり返したときに VC のチャットに送るか（ホストが選ぶ。はじめはオン）
      addColumnIfMissing(sql, "room", "discord", "INTEGER NOT NULL DEFAULT 0");
      addColumnIfMissing(sql, "room", "discord_channel_id", "TEXT");
      addColumnIfMissing(
        sql,
        "room",
        "discord_can_post",
        "INTEGER NOT NULL DEFAULT 0",
      );
      addColumnIfMissing(
        sql,
        "room",
        "channel_post",
        "INTEGER NOT NULL DEFAULT 1",
      );
      // discord_guild_id はアクティビティを開いたサーバー、discord_bot_in_guild は Bot がそのサーバーに入っているか
      // （1・0。まだ確かめていない・確かめられなかったときは NULL）
      addColumnIfMissing(sql, "room", "discord_guild_id", "TEXT");
      addColumnIfMissing(sql, "room", "discord_bot_in_guild", "INTEGER");
      // Bot の、アクティビティを開いたチャンネルでの権限（DiscordBotPermissions の JSON）
      addColumnIfMissing(sql, "room", "discord_bot_permissions", "TEXT");
      // いまの結果を VC のチャットに送ったか（1・0）。同じ結果を 2 回送らないため
      addColumnIfMissing(
        sql,
        "room",
        "result_posted",
        "INTEGER NOT NULL DEFAULT 0",
      );
      // result でホストが「もう一度」を選び、みんなの「準備OK」を待っているか（1・0）と、次のゲームのお題
      addColumnIfMissing(
        sql,
        "room",
        "awaiting_next_game",
        "INTEGER NOT NULL DEFAULT 0",
      );
      addColumnIfMissing(sql, "room", "next_prompt", "TEXT");
      // アクティビティのインスタンスと、接続が切れた人がまだ開いているかを最後に Discord に聞いた時刻
      addColumnIfMissing(sql, "room", "discord_instance_id", "TEXT");
      addColumnIfMissing(sql, "room", "discord_activity_checked_at", "INTEGER");
      // seq は参加した順
      ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS players (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          token TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          is_host INTEGER NOT NULL,
          avatar INTEGER NOT NULL DEFAULT 0
        )`,
      );
      // avatar はアバターのイラストの番号。参加したときに選ぶ（Web 版は game.ts の pickAvatar、Discord は pickDiscordAvatar）。
      // ホストが変わっても入れ替えない
      addColumnIfMissing(
        sql,
        "players",
        "avatar",
        "INTEGER NOT NULL DEFAULT 0",
      );
      // Discord の部屋で、Discord のユーザー ID（開き直したときに同じ参加者に戻す）とアイコンの URL
      addColumnIfMissing(sql, "players", "discord_user_id", "TEXT");
      addColumnIfMissing(sql, "players", "avatar_url", "TEXT");
      // 接続が切れた時刻（UNIX 時間のミリ秒。つながっていれば NULL）。待機とふりかえりで、退出したことにする時刻を決める
      addColumnIfMissing(sql, "players", "away_since", "INTEGER");
      // ブラウザごとの ID（Web 版だけ）。キックした人を、もう一度入れないようにするとき（bans）に使う
      addColumnIfMissing(sql, "players", "client_id", "TEXT");
      // 観戦している人（WatcherRow）。seq は観戦を始めた順。
      // waiting_since は参加を希望した時刻で、希望している人は、空きができたときと、次のゲームが始まるときに参加者に移す。
      // away_since は players と同じ
      const createWatchers = `CREATE TABLE IF NOT EXISTS watchers (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          token TEXT NOT NULL UNIQUE,
          discord_user_id TEXT UNIQUE,
          name TEXT NOT NULL,
          avatar_url TEXT,
          avatar INTEGER,
          waiting_since INTEGER,
          away_since INTEGER
        )`;
      sql.exec(createWatchers);
      // 前に作った部屋の表は Discord 専用（discord_user_id が必須）なので、作り直して移す。前の観戦者は、全員が参加を待っていた
      if (
        !sql
          .exec<{ name: string }>("PRAGMA table_info(watchers)")
          .toArray()
          .some((c) => c.name === "waiting_since")
      ) {
        sql.exec("ALTER TABLE watchers RENAME TO watchers_old");
        sql.exec(createWatchers);
        sql.exec(
          `INSERT INTO watchers (seq, id, token, discord_user_id, name, avatar_url, waiting_since)
           SELECT seq, id, token, discord_user_id, name, avatar_url, seq FROM watchers_old`,
        );
        sql.exec("DROP TABLE watchers_old");
      }
      // players の client_id と同じ
      addColumnIfMissing(sql, "watchers", "client_id", "TEXT");
      // ホストが「このルームでの再参加を許可しない」でキックした人（banKey）。部屋がなくなるまで入れない
      sql.exec("CREATE TABLE IF NOT EXISTS bans (key TEXT PRIMARY KEY)");
      // 投稿は 1 人 1 行（1 人 1 枚）。写真の画像は R2 に置き、ここには R2 のキー（photo_key）だけを置く。
      // 写真を選び直したら、id（投稿 ID）と photo_key を新しくする。reason は撮った理由を受け取るまで NULL。
      // display_order は見せる順で、commenting に進むときに、撮った理由まで投稿し終えた写真にだけ、ばらばらに付ける
      ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS posts (
          author_id TEXT PRIMARY KEY,
          id TEXT NOT NULL UNIQUE,
          photo_key TEXT NOT NULL,
          reason TEXT,
          display_order INTEGER
        )`,
      );
      addColumnIfMissing(sql, "posts", "display_order", "INTEGER");
      // コメントは、1 人が 1 枚の写真に 1 件（もう一度送ると書き直す）。seq は書かれた順。
      // x・y は、写真の一部分へのコメントで虫眼鏡を置いた場所（写真の幅・高さに対する割合）、
      // size は虫眼鏡の大きさ（MagnifierSizeSchema）。写真全体へのコメントは NULL
      sql.exec(
        `CREATE TABLE IF NOT EXISTS comments (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          post_id TEXT NOT NULL,
          author_id TEXT NOT NULL,
          text TEXT NOT NULL,
          x REAL,
          y REAL,
          size TEXT,
          UNIQUE (post_id, author_id)
        )`,
      );
      addColumnIfMissing(sql, "comments", "x", "REAL");
      addColumnIfMissing(sql, "comments", "y", "REAL");
      addColumnIfMissing(sql, "comments", "size", "TEXT");
      // コメントについた「！」（カジュアルだけ）。1 件のコメントに 1 人 1 つ。次のゲームが始まるとき（beginNextGame）に消す
      sql.exec(
        `CREATE TABLE IF NOT EXISTS exclamations (
          comment_id TEXT NOT NULL,
          player_id TEXT NOT NULL,
          PRIMARY KEY (comment_id, player_id)
        )`,
      );
      // commenting で、最後の写真で「次へ」を押した参加者
      sql.exec(
        "CREATE TABLE IF NOT EXISTS commenting_done (player_id TEXT PRIMARY KEY)",
      );
      // commenting で、参加者がいまコメントを書いている写真（投稿 ID）。みんなの進み具合に何枚目かを出すため
      sql.exec(
        "CREATE TABLE IF NOT EXISTS commenting_photo (player_id TEXT PRIMARY KEY, post_id TEXT NOT NULL)",
      );
      // posting で、投稿し終えたあとに「選び直す」を押し、投稿し直している参加者。投稿し直すまでは、終えていないことにする
      sql.exec(
        "CREATE TABLE IF NOT EXISTS posting_editing (player_id TEXT PRIMARY KEY)",
      );
      // 「準備OK」を押した参加者（reveal のいまの写真と、result の「もう一度」）。次に進むときに消す
      sql.exec("CREATE TABLE IF NOT EXISTS ready (player_id TEXT PRIMARY KEY)");
      // ひっくり返し・結果のあいだに抜けた人（#149）。写真とコメントは残すので、
      // 撮った人・書いた人として出す名前とアバターを取っておく。次のゲームが始まるとき（beginNextGame）に消す
      sql.exec(
        `CREATE TABLE IF NOT EXISTS left_players (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          avatar INTEGER NOT NULL,
          avatar_url TEXT
        )`,
      );
    });
  }

  // ---- 部屋の Worker（index.ts）から呼ぶ RPC ----

  /** 参加者を足す。asHost は部屋を作った人のときだけ true にする。clientId はブラウザごとの ID */
  async addPlayer(
    roomId: RoomId,
    name: PlayerName,
    asHost: boolean,
    clientId: ClientId | null,
  ): Promise<JoinResult> {
    if (clientId && this.isBanned(banKey({ clientId }))) {
      return { ok: false, reason: "banned" };
    }
    const room = this.readRoom();
    if (!room) {
      // 作った人が WebSocket でつながらないまま放っておかれても片付くよう、
      // はじめは「全員の接続が切れている」ことにする
      this.ctx.storage.sql.exec(
        "INSERT INTO room (id, room_id, phase, empty_since) VALUES (1, ?, ?, ?)",
        roomId,
        "lobby" satisfies Phase,
        Date.now(),
      );
    } else if (room.phase !== "lobby") {
      // ゲームが始まったら、新しい人は入れない（再接続はトークンでできる）
      return { ok: false, reason: "started" };
    }
    const players = this.readPlayers();
    if (players.length >= ROOM_CAPACITY) {
      return { ok: false, reason: "full" };
    }
    const playerId = crypto.randomUUID();
    const token = randomToken();
    const avatar = pickAvatar(
      players.map((p) => p.avatar),
      asHost,
    );
    this.ctx.storage.sql.exec(
      "INSERT INTO players (id, token, name, is_host, avatar, client_id, away_since) VALUES (?, ?, ?, ?, ?, ?, ?)",
      playerId,
      token,
      name,
      // みんなが観戦に移って参加者がいなければ、最初に参加した人がホストになる
      asHost || players.length === 0 ? 1 : 0,
      avatar,
      clientId,
      // WebSocket でつながるまでは、接続が切れていることにする（つながらないままなら、退出したことにする）
      Date.now(),
    );
    this.broadcastState();
    await this.syncAlarm();
    return { ok: true, value: { roomId, playerId, token } };
  }

  /**
   * Discord の部屋に入る。本人がそのインスタンスにいることは、呼ぶ前に Worker（index.ts）で確かめておく。
   * - 前に入ったことがある人（同じ Discord のユーザー ID）は、同じ参加者（か観戦者）に戻す
   * - 待機中で空きがあれば参加者にする。部屋を開いた最初の人がホストになる
   * - ゲームの途中か、部屋がいっぱいなら、参加を希望している観戦者にする（次のゲームが始まるときなどに参加者に移す）
   * - ホストが再参加を許可しなかった人は、観戦もできない
   */
  async joinDiscord(
    roomId: RoomId,
    input: DiscordJoinInput,
  ): Promise<JoinResult> {
    if (this.isBanned(banKey({ discordUserId: input.discordUserId }))) {
      return { ok: false, reason: "banned" };
    }
    // 部屋を作って最初の人を入れるまでは await を挟まない（同時に開いた人がいても、最初の人がホストになるように）
    const created = !this.readRoom();
    if (created) {
      // 作った人が WebSocket でつながらないまま放っておかれても片付くよう、はじめは「全員の接続が切れている」ことにする
      this.ctx.storage.sql.exec(
        `INSERT INTO room (id, room_id, phase, empty_since, discord, discord_channel_id, discord_guild_id, discord_can_post, discord_instance_id)
         VALUES (1, ?, ?, ?, 1, ?, ?, ?, ?)`,
        roomId,
        "lobby" satisfies Phase,
        Date.now(),
        input.channelId,
        input.guildId,
        input.canPost ? 1 : 0,
        input.instanceId,
      );
    }
    // 人が入るたびに、Bot がサーバーに入っているかと、権限を確かめ直す（入るのは待たない）
    this.ctx.waitUntil(this.refreshBot());
    const room = this.readRoom();
    const player = this.ctx.storage.sql
      .exec<{ id: string; token: string }>(
        "SELECT id, token FROM players WHERE discord_user_id = ?",
        input.discordUserId,
      )
      .toArray()[0];
    if (player) {
      // アイコンは変わっているかもしれないので新しくする。名前は待機画面で変えたかもしれないので、そのままにする。
      // 接続が切れていた人は、いま開き直したところなので、切れた時刻を数え直す（leaveClosedActivity で外さないように）
      this.ctx.storage.sql.exec(
        `UPDATE players SET avatar_url = ?,
           away_since = CASE WHEN away_since IS NULL THEN NULL ELSE ? END
         WHERE id = ?`,
        input.avatarUrl,
        Date.now(),
        player.id,
      );
      this.broadcastState();
      return {
        ok: true,
        value: { roomId, playerId: player.id, token: player.token },
      };
    }
    const watcher = this.ctx.storage.sql
      .exec<{ id: string; token: string }>(
        "SELECT id, token FROM watchers WHERE discord_user_id = ?",
        input.discordUserId,
      )
      .toArray()[0];
    if (watcher) {
      this.ctx.storage.sql.exec(
        `UPDATE watchers SET avatar_url = ?,
           away_since = CASE WHEN away_since IS NULL THEN NULL ELSE ? END
         WHERE id = ?`,
        input.avatarUrl,
        Date.now(),
        watcher.id,
      );
      this.broadcastState();
      return {
        ok: true,
        value: { roomId, playerId: watcher.id, token: watcher.token },
      };
    }
    const id = crypto.randomUUID();
    const token = randomToken();
    const players = this.readPlayers();
    if (room?.phase === "lobby" && players.length < DISCORD_ROOM_CAPACITY) {
      this.ctx.storage.sql.exec(
        `INSERT INTO players (id, token, name, is_host, avatar, discord_user_id, avatar_url, away_since)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        token,
        input.name,
        players.length === 0 ? 1 : 0,
        pickDiscordAvatar(players.map((p) => p.avatar)),
        input.discordUserId,
        input.avatarUrl,
        Date.now(),
      );
      this.broadcastState();
    } else {
      this.ctx.storage.sql.exec(
        `INSERT INTO watchers (id, token, discord_user_id, name, avatar_url, waiting_since, away_since)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        token,
        input.discordUserId,
        input.name,
        input.avatarUrl,
        Date.now(),
        Date.now(),
      );
      this.broadcastState();
    }
    await this.syncAlarm();
    return { ok: true, value: { roomId, playerId: id, token } };
  }

  /**
   * 「退出」。待機中だけでなく、ゲームの途中でもできる（#149）。
   * - 投稿・コメントのあいだは、抜けた人の写真（R2 も）・撮った理由・コメントと、その写真へのほかの人のコメントを消す。
   *   残った人が全員終えていれば、制限時間を待たずに進む（抜けた人を待たない）
   * - ひっくり返し・結果のあいだは、写真とコメントを残す（もう全員に見えている）。撮った人・書いた人として出せるよう、
   *   名前とアバターを取っておく
   * - ホストが抜けたら、残った人のうち一番先に入った人がホストになる（deletePlayer）
   * - ゲームの途中で、つながっている参加者がいなくなったら、すぐに部屋を片付ける（cleanup）
   * - 投稿・コメント・ひっくり返しのあいだに、ほかの人がみんな退出して 1 人だけ残ったら、ゲームを終えて部屋を片付ける。
   *   残った人には GameOver で接続を閉じ、画面で「ゲームがおわりました」を出してもらう（endsAfterLeave）
   */
  async removePlayer(token: SessionToken): Promise<LeaveResult> {
    const watcher = this.findWatcherByToken(token);
    if (watcher) {
      await this.removeWatcher(
        watcher.id,
        CloseCode.InvalidSession,
        "退出しました",
      );
      return "ok";
    }
    const player = this.findPlayerByToken(token);
    const room = this.readRoom();
    if (!player || !room) return "invalid";
    await this.removeFromRoom(
      player,
      room,
      CloseCode.InvalidSession,
      "退出しました",
    );
    return "ok";
  }

  /** このトークンの参加者（か観戦者）が、まだ部屋にいるか（開き直したときに、「再接続しますか？」と聞くかを決めるため） */
  async hasPlayer(token: SessionToken): Promise<boolean> {
    return (
      !this.deleted &&
      (this.findPlayerByToken(token) ?? this.findWatcherByToken(token)) !== null
    );
  }

  /** 観戦している人を部屋から外す（退出・キック・接続が切れたまま）。写真もコメントもないので、ゲームには影響しない */
  private async removeWatcher(id: PlayerId, code: number, reason: string) {
    this.ctx.storage.sql.exec("DELETE FROM watchers WHERE id = ?", id);
    for (const ws of this.ctx.getWebSockets()) {
      if (playerIdOf(ws) === id) ws.close(code, reason);
    }
    this.broadcastState();
    await this.updateConnections();
  }

  /**
   * 参加者を部屋から外し、そのあとの後始末をする。「退出」と、ゲームの途中のホストの「部屋からキック」と、
   * 待機・ふりかえりで接続が切れたままの人を退出したことにするとき（leaveDisconnected）と、
   * Discord でアクティビティを閉じた人を退出したことにするとき（leaveClosedActivity）に使う
   * （どれも、抜けた人の写真・コメントの扱いと、そのあとの進め方は同じ）。code・reason は、外した人の接続を閉じるときに送る
   */
  private async removeFromRoom(
    player: PlayerRow,
    room: RoomInfo,
    code: number,
    reason: string,
  ): Promise<void> {
    // ここから SQLite を書き換え終えるまでは await を挟まない（そのあいだに、ほかの処理が動かないように）
    let photoKeys: string[] = [];
    // アイデアハックで、ゲームに出す 1 枚の写真を投稿した人が抜けたら、写真がなくなるので、ゲームを中断する（下）
    const posterLeft =
      abortsAfterPosterLeaves(room.mode, room.phase) &&
      this.readGamePosts().some((p) => p.authorId === player.id);
    if (keepsLeaverContributions(room.phase)) {
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO left_players (id, name, avatar, avatar_url) VALUES (?, ?, ?, ?)",
        player.id,
        player.name,
        player.avatar,
        player.avatarUrl,
      );
    } else {
      photoKeys = this.deleteContributions(player.id);
    }
    this.deletePlayer(player, code, reason);
    // ゲームの途中の退出で、つながっている参加者がいなくなったら、すぐに部屋を片付ける（R2 の写真も全部消す）。
    // 切断中の人が残っていても片付ける（戻ってきても、部屋がないので、トップ画面に戻る）
    const connectedPlayers = this.connectedSockets().filter(
      (c) => !c.watching,
    ).length;
    if (closesAfterLeave(room.phase, connectedPlayers)) {
      // Web 版で観戦している人が残っていたら、終わった理由を出す（Discord では、自動で新しい部屋に入り直す）
      if (room.discord) await this.cleanup(room);
      else {
        await this.cleanup(
          room,
          CloseCode.GameOver,
          "ほかの人がみんな退出しました",
        );
      }
      return;
    }
    // 退出していない参加者（切断中の人も数える）が 1 人だけになったら、1 人ではゲームを続けられないので終える
    const remainingPlayers = this.playerCount();
    if (endsAfterLeave(room.phase, remainingPlayers)) {
      await this.cleanup(
        room,
        CloseCode.GameOver,
        "ほかの人がみんな退出しました",
      );
      return;
    }
    if (posterLeft) {
      // ホストの「中断」と同じく待機に戻す。画面で理由を出せるよう、部屋の状態より先に知らせる
      photoKeys = [...photoKeys, ...this.beginNextGame(room, "lobby")];
      for (const c of this.connectedSockets()) {
        send(c.ws, { type: "notice", notice: "posterLeft" });
      }
    } else if (room.phase === "posting") {
      if (this.allPostingDone(room.mode)) this.enterCommenting(room);
    } else if (room.phase === "commenting") {
      // 抜けた人の写真が消えて、コメントする写真がなくなった人は、終えたことにする
      this.markDoneIfNothingToComment(room.mode);
      if (this.allCommentingDone()) this.enterReveal();
    } else if (room.awaitingNextGame && !hasEnoughPlayers(remainingPlayers)) {
      // 次のゲームを始める人数が足りなくなったので、「もう一度」を選ぶ前に戻す
      this.cancelNextGame();
    } else {
      photoKeys = this.proceedIfReady() ?? photoKeys;
    }
    await this.commit();
    await this.updateConnections();
    for (const key of photoKeys) await this.deletePhotoObject(key);
  }

  /**
   * 投稿・コメントのあいだに抜けた人の分を消す: その人の投稿と、その写真へのコメント、その人が書いたコメント。
   * R2 から消す写真のキーを返す（SQLite を書き換え終えてから消す）
   */
  private deleteContributions(playerId: PlayerId): string[] {
    const post = this.ctx.storage.sql
      .exec<{ id: string; photo_key: string }>(
        "SELECT id, photo_key FROM posts WHERE author_id = ?",
        playerId,
      )
      .toArray()[0];
    if (post) {
      this.ctx.storage.sql.exec(
        "DELETE FROM comments WHERE post_id = ?",
        post.id,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM posts WHERE author_id = ?",
        playerId,
      );
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM comments WHERE author_id = ?",
      playerId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM commenting_done WHERE player_id = ?",
      playerId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM commenting_photo WHERE player_id = ?",
      playerId,
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM posting_editing WHERE player_id = ?",
      playerId,
    );
    return post ? [post.photo_key] : [];
  }

  /**
   * 写真の本文を読む前に、送ってよい人か確かめる。参加者でない人や、続けて送りすぎている人が送ってきた大きな本文を、
   * 読まずに断るため。本文を読んでいるあいだに変わるかもしれないので、保存するとき（uploadPhoto）にもう一度確かめる
   */
  async checkUpload(token: SessionToken): Promise<UploadCheck> {
    if (this.deleted) return "invalid";
    const uploader = this.uploader(token);
    if (!uploader.ok) return uploader.reason;
    return this.acceptSend(
      this.uploadHistory,
      uploader.player.id,
      PHOTO_UPLOAD_LIMIT_PER_MINUTE,
      60_000,
    )
      ? "ok"
      : "tooMany";
  }

  /**
   * 写真を R2 に保存し、送った人の投稿の写真にする（posting のあいだだけ）。
   * 1 人 1 枚なので、選び直したら前の写真と置き換え、前の写真は R2 から消す。
   * JPEG か・大きさが上限以下かは、呼ぶ前に Worker（index.ts）で確かめておく
   */
  async uploadPhoto(
    token: SessionToken,
    photo: Uint8Array,
  ): Promise<UploadPhotoResult> {
    const before = this.uploader(token);
    if (!before.ok) return before;
    const key = newPhotoKey(this.ctx.id.toString());
    await this.env.PHOTOS.put(key, photo, {
      httpMetadata: { contentType: "image/jpeg" },
    });
    // R2 に書いているあいだに、ほかの処理（フェーズが進む・退出など）が動いているかもしれないので、もう一度確かめる
    const after = this.uploader(token);
    if (!after.ok) {
      await this.deletePhotoObject(key);
      return after;
    }
    // ここから SQLite を書き換えるまでは await を挟まないので、同じ人が続けて送っても、前の写真を取りこぼさない
    const old = this.ctx.storage.sql
      .exec<{ photo_key: string }>(
        "SELECT photo_key FROM posts WHERE author_id = ?",
        after.player.id,
      )
      .toArray()[0];
    const postId = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO posts (author_id, id, photo_key) VALUES (?, ?, ?)
       ON CONFLICT (author_id) DO UPDATE SET id = excluded.id, photo_key = excluded.photo_key`,
      after.player.id,
      postId,
      key,
    );
    // 撮った理由まで投稿したあとに選び直したら、自分の投稿（myPost）の ID が変わるので知らせる
    this.broadcastState();
    if (old) await this.deletePhotoObject(old.photo_key);
    return { ok: true, postId };
  }

  /** 写真を受け取る人に、その写真を見せてよいか確かめ、R2 のキーを返す */
  async findPhoto(
    token: SessionToken,
    postId: PostId,
  ): Promise<FindPhotoResult> {
    // 観戦している人も、reveal からは写真を見られる
    const player = this.findPlayerByToken(token);
    const viewer = player ?? this.findWatcherByToken(token);
    if (!viewer) return { ok: false, reason: "invalid" };
    const room = this.readRoom();
    const post = this.ctx.storage.sql
      .exec<PostSqlRow>(
        "SELECT author_id, photo_key, reason FROM posts WHERE id = ?",
        postId,
      )
      .toArray()[0];
    if (
      !room ||
      !post ||
      !canViewPhoto(
        room.phase,
        viewer.id,
        { authorId: post.author_id, reason: post.reason },
        player === null,
      )
    ) {
      return { ok: false, reason: "notFound" };
    }
    return { ok: true, key: post.photo_key };
  }

  /** 結果の画像の本文を読む前に、送ってよい人か確かめる（checkUpload と同じ）。読んだあとに claimResultPost で確かめ直す */
  async checkResultPost(token: SessionToken): Promise<UploadCheck> {
    if (this.deleted) return "invalid";
    const poster = this.resultPoster(token);
    if (!poster.ok) return poster.reason;
    return this.acceptSend(
      this.resultImagesHistory,
      poster.player.id,
      RESULT_IMAGES_LIMIT_PER_MINUTE,
      60_000,
    )
      ? "ok"
      : "tooMany";
  }

  /**
   * 結果（result）の写真を VC のチャットに送ってよいか確かめ、送る文の中身を返す。
   * 画像（写真に虫眼鏡を重ねたもの）は、ホストの画面が作って Worker に送り、Worker が Discord に送る
   * （Worker の POST /api/rooms/:roomId/result-images）。写真ごとに、写真・撮った人・本人のコメント・
   * みんなのコメントを 1 つの Embed にし、ひっくり返した順に並べて、1 つのメッセージにまとめる。
   * 写真ごとに送ると、ひっくり返しのあいだに通知が何度も届いてうるさいため。
   * 結果まで待つので、まだ開いていないコメントを、チャットで先に見せることもない。
   * 送ってよいのは、ホストから、Discord の部屋の投稿できる場所で、ホストがオンにしていて、
   * Bot がサーバーにいないと分かっていないとき。1 回の結果で 1 回だけなので、返すときに「送った」にする
   * （Discord に送れなくても、もう一度は送らない。ゲームは止めない）
   */
  async claimResultPost(
    token: SessionToken,
    postIds: readonly PostId[],
  ): Promise<ClaimResultPostResult> {
    const poster = this.resultPoster(token);
    if (!poster.ok) return poster;
    const { room, discord } = poster;
    // 送ってきた画像が、ゲームに出た写真と 1 枚ずつ対応しているか
    const posts = this.readGamePosts();
    const ids = new Set(postIds);
    if (
      ids.size !== postIds.length ||
      ids.size !== posts.length ||
      posts.some((p) => !ids.has(p.id))
    ) {
      return { ok: false, reason: "mismatch" };
    }
    // ここまで await を挟まないので、同時に 2 回届いても、送るのは 1 回だけ
    this.ctx.storage.sql.exec("UPDATE room SET result_posted = 1 WHERE id = 1");
    // ひっくり返し・結果のあいだに抜けた人の写真とコメントも、名前を付けて送る
    const people = [...this.readPlayers(), ...this.readLeftPlayers()];
    const playerOf = (id: PlayerId) => people.find((p) => p.id === id);
    // 結果画面と同じ順に並べる
    const comments = sortByExclamations(this.readComments());
    return {
      ok: true,
      channelId: discord.channelId,
      prompt: room.prompt,
      photos: posts.map((post) => ({
        postId: post.id,
        author: {
          name: playerOf(post.authorId)?.name ?? "？",
          avatarUrl: playerOf(post.authorId)?.avatarUrl ?? null,
        },
        reason: post.reason,
        comments: comments
          .filter((c) => c.postId === post.id)
          .map((c) => ({
            authorName: playerOf(c.authorId)?.name ?? "？",
            text: c.text,
            pointed: c.point !== null,
          })),
      })),
    };
  }

  /**
   * ふりかえりの視点カードの画像を、頼んだ本人の DM に送ってよいか確かめ、本人の Discord のユーザー ID を返す。
   * 観戦している人も、ふりかえりを見られるので送れる。画像の本文を読む前に呼ぶ。
   * 送る相手は本人だけなので、読んだあとには確かめ直さない
   */
  async checkDmImage(token: SessionToken): Promise<DmImageCheck> {
    if (this.deleted) return { ok: false, reason: "invalid" };
    const person = this.ctx.storage.sql
      .exec<{ id: string; discord_user_id: string | null }>(
        `SELECT id, discord_user_id FROM players WHERE token = ?1
         UNION ALL SELECT id, discord_user_id FROM watchers WHERE token = ?1`,
        token,
      )
      .toArray()[0];
    if (!person) return { ok: false, reason: "invalid" };
    const room = this.readRoom();
    // Web 版の部屋には、Discord のユーザー ID がない
    if (room?.phase !== "result" || !person.discord_user_id) {
      return { ok: false, reason: "closed" };
    }
    if (
      !this.acceptSend(
        this.dmImagesHistory,
        person.id,
        DM_IMAGES_LIMIT_PER_MINUTE,
        60_000,
      )
    ) {
      return { ok: false, reason: "tooMany" };
    }
    return {
      ok: true,
      discordUserId: person.discord_user_id,
      botInGuild: room.discord?.botInGuild ?? null,
    };
  }

  /** 結果の写真を VC のチャットに送ってよい参加者か（claimResultPost の、写真のほかの条件） */
  private resultPoster(
    token: SessionToken,
  ):
    | { ok: true; player: PlayerRow; room: RoomInfo; discord: DiscordRoomInfo }
    | { ok: false; reason: "invalid" | "closed" } {
    const player = this.findPlayerByToken(token);
    if (!player) return { ok: false, reason: "invalid" };
    const room = this.readRoom();
    const discord = room?.discord;
    if (
      room?.phase !== "result" ||
      room.resultPosted ||
      !player.isHost ||
      !discord ||
      !postsToDiscordChannel(discord)
    ) {
      return { ok: false, reason: "closed" };
    }
    return { ok: true, player, room, discord };
  }

  /** 写真をアップロードしてよい参加者か。トークンが正しく、posting のときだけ */
  private uploader(
    token: SessionToken,
  ):
    | { ok: true; player: PlayerRow }
    | { ok: false; reason: "invalid" | "closed" } {
    const player = this.findPlayerByToken(token);
    if (!player) return { ok: false, reason: "invalid" };
    const room = this.readRoom();
    if (room?.phase !== "posting") {
      return { ok: false, reason: "closed" };
    }
    // アイデアハックでは、写真を出すのはホストだけ（画面でも、ほかの人には写真を選ぶ画面を出さない）
    if (!canUploadPhoto(room.mode, player.isHost)) {
      return { ok: false, reason: "closed" };
    }
    return { ok: true, player };
  }

  /** R2 の写真を消す。消せなくても、部屋の後片付けで部屋ごと消えるので、エラーにはしない */
  private async deletePhotoObject(key: string) {
    try {
      await this.env.PHOTOS.delete(key);
    } catch (e) {
      console.error("写真を R2 から消せませんでした", key, e);
    }
  }

  /**
   * 参加者を消す。参加者を消すのは、「退出」・ホストの「部屋からキック」と、待機・ふりかえりで接続が切れたままのときだけ。
   * 消した人の接続は閉じる（code で、つなぎ直しても戻れないことを伝える）
   */
  private deletePlayer(player: PlayerRow, code: number, reason: string) {
    this.ctx.storage.sql.exec("DELETE FROM players WHERE id = ?", player.id);
    if (player.isHost) {
      // 仮: ホストが退出したら、残っている人のうち一番先に入った人をホストにする
      this.ctx.storage.sql.exec(
        "UPDATE players SET is_host = 1 WHERE seq = (SELECT MIN(seq) FROM players)",
      );
    }
    for (const ws of this.ctx.getWebSockets()) {
      if (playerIdOf(ws) === player.id) ws.close(code, reason);
    }
    // 待機中に空きができたので、参加を希望している観戦者を入れる（ゲームの途中には入れない）
    if (this.inLobby()) this.promoteWatchers();
    this.broadcastState();
  }

  /**
   * 参加を希望している観戦者を、参加者に移す。次のゲームが始まるとき（「ルームに戻る」「もう一度」）と、
   * 待機中に空きができたとき・参加を希望したときに呼ぶ。つながっている人から、希望した順に、定員まで移す。
   * 移した人の接続の attachment は観戦者の ID のままで、それが参加者 ID になるので、つなぎ直さなくてよい。
   * closing は閉じかけの接続で、つながっている人に数えない
   */
  private promoteWatchers(closing?: WebSocket) {
    const room = this.readRoom();
    if (!room) return;
    const capacity = room.discord ? DISCORD_ROOM_CAPACITY : ROOM_CAPACITY;
    const promoted = watchersToPromote(
      this.readWatchers(),
      new Set(this.connectedSockets(closing).map((c) => c.playerId)),
      capacity - this.playerCount(),
    );
    for (const w of promoted) {
      const players = this.readPlayers();
      const used = players.map((p) => p.avatar);
      const avatar =
        w.avatar !== null && !used.includes(w.avatar)
          ? w.avatar
          : room.discord
            ? pickDiscordAvatar(used)
            : pickAvatar(used, false);
      this.ctx.storage.sql.exec(
        `INSERT INTO players (id, token, name, is_host, avatar, discord_user_id, avatar_url, client_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        w.id,
        w.token,
        w.name,
        players.length === 0 ? 1 : 0,
        avatar,
        w.discordUserId,
        w.avatarUrl,
        w.clientId,
      );
      this.ctx.storage.sql.exec("DELETE FROM watchers WHERE id = ?", w.id);
    }
  }

  /**
   * Discord の部屋で、ホストの接続が切れていたら、つながっている参加者のうち一番先に入った人にホストを移す
   * （Discord ではアクティビティを閉じたら戻ってこないことが多く、ホストがいないと進められなくなるため）。
   * 閉じた人が戻ってきても、ホストには戻さない。closing は閉じかけの接続で、つながっている人に数えない
   */
  private handOverHostIfAway(closing?: WebSocket): string[] {
    if (!this.readRoom()?.discord) return [];
    const players = this.readPlayers();
    const connected = new Set(
      this.connectedSockets(closing)
        .filter((c) => !c.watching)
        .map((c) => c.playerId),
    );
    const host = players.find((p) => p.isHost);
    if (host && connected.has(host.id)) return [];
    const next = players.find((p) => connected.has(p.id));
    if (!next) return [];
    this.ctx.storage.sql.exec(
      "UPDATE players SET is_host = CASE WHEN id = ? THEN 1 ELSE 0 END",
      next.id,
    );
    // アイデアハックの投稿のあいだなら、前のホストの写真を消して、新しいホストに出してもらう
    return this.dropNonHostPosts();
  }

  // ---- WebSocket ----

  async fetch(request: Request): Promise<Response> {
    if (this.deleted) {
      return new Response("この部屋は見つかりません", { status: 404 });
    }
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("WebSocket で接続してください", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    // ws.accept() だと Hibernation が効かないので、ctx.acceptWebSocket() を使う。
    // 誰の接続かは、最初の hello でトークンを受け取ってから attachment に入れる
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      connectedAt: Date.now(),
    } satisfies Attachment);
    this.dropPendingConnections();
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * hello をまだ送っていない接続が多すぎたら、古いものから閉じる。
   * つなぐだけなら、ルーム ID を知っていればだれでもできるので、そのままにした接続をためこまないようにする
   */
  private dropPendingConnections() {
    const pending = this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN)
      .flatMap((ws) => {
        const attachment = attachmentOf(ws);
        return attachment && "connectedAt" in attachment
          ? [{ ws, connectedAt: attachment.connectedAt }]
          : [];
      })
      .sort((a, b) => a.connectedAt - b.connectedAt);
    const excess = Math.max(0, pending.length - PENDING_CONNECTIONS_MAX);
    for (const { ws } of pending.slice(0, excess)) {
      ws.close(WS_POLICY_VIOLATION, "hello が届きませんでした");
    }
  }

  /**
   * 続けて送りすぎていないか。受け付けるなら、送った時刻を history に残して true を返す。
   * history はメモリにある（Hibernation で消えても、回数が 0 に戻るだけ）
   */
  private acceptSend(
    history: Map<PlayerId, number[]>,
    playerId: PlayerId,
    limit: number,
    windowMs: number,
  ): boolean {
    const sent = acceptWithin(
      history.get(playerId) ?? [],
      Date.now(),
      limit,
      windowMs,
    );
    if (!sent) return false;
    history.set(playerId, sent);
    return true;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    // こちらから閉じたあとに届いた分は、読まずに捨てる
    if (this.deleted || ws.readyState !== WebSocket.OPEN) return;
    const playerId = playerIdOf(ws);
    // 画面からは届かない量なので、エラーは返さずに閉じる
    if (
      playerId &&
      !this.acceptSend(
        this.messageHistory,
        playerId,
        MESSAGE_LIMIT,
        MESSAGE_WINDOW_MS,
      )
    ) {
      ws.close(WS_POLICY_VIOLATION, "続けて送りすぎです");
      return;
    }
    const parsed = parseClientMessage(message);
    // 誰の接続か分かるまでは、hello しか受け付けない
    if (!playerId && parsed?.type !== "hello") {
      ws.close(CloseCode.InvalidSession, "先に hello を送ってください");
      return;
    }
    if (!parsed) {
      send(ws, { type: "error", error: "メッセージの形が正しくありません" });
      return;
    }
    if (parsed.type === "hello") {
      await this.hello(ws, parsed.token, parsed.device);
      return;
    }
    // 参加と観戦の切り替えは、観戦している人も送れる
    if (parsed.type === "watch" || parsed.type === "play") {
      await this.switchWatching(ws, parsed.type);
      return;
    }
    // Bot の確かめ直しは、画面が自動で送る（ウィンドウに戻ってきたときなど）。観戦している人も送れ、エラーは返さない
    // （何もしていないのにエラーが出ないように）。待機中でないときと、短い間に何度も頼まれたときは、確かめずに終わる
    if (parsed.type === "checkDiscordBot") {
      await this.refreshBot();
      return;
    }
    // hello のあとのメッセージは、送った参加者が決まっている
    const sender = this.senderOf(ws);
    if (!sender) {
      // 観戦している人は、上のもののほかは、見るだけで何も送れない
      send(ws, { type: "error", error: "観戦しているあいだはできません" });
      return;
    }
    switch (parsed.type) {
      // ホストの譲渡とキックは、ゲームの途中でもできる
      case "transferHost":
        await this.transferHost(ws, sender, parsed.playerId);
        return;
      case "kick":
        await this.kick(ws, sender, parsed.playerId, parsed.ban);
        return;
      // 名前の変更・モードとお題の切り替えは、待機画面でだけできる
      case "rename":
      case "setMode":
      case "setPromptStyle":
      case "setCustomPrompt":
      case "setChannelPost":
        await this.lobbyAction(ws, sender, parsed);
        return;
      case "start":
        await this.start(ws, sender);
        return;
      case "post":
        await this.post(ws, sender, parsed.reason);
        return;
      case "comment":
        this.comment(ws, sender, parsed.postId, parsed.text, parsed.point);
        return;
      case "deleteComment":
        this.deleteComment(ws, sender, parsed.postId);
        return;
      case "viewPhoto":
        this.viewPhoto(sender, parsed.postId);
        return;
      case "finishCommenting":
        await this.finishCommenting(ws, sender);
        return;
      case "resumeCommenting":
        await this.resumeCommenting(ws, sender);
        return;
      case "resumePosting":
        await this.resumePosting(ws, sender);
        return;
      case "advance":
        await this.advance(ws, sender, parsed.step);
        return;
      case "ready":
        await this.ready(ws, sender, parsed.step);
        return;
      case "unready":
        await this.unready(ws, sender, parsed.step);
        return;
      case "reaction":
        this.reaction(sender, parsed.kind);
        return;
      case "exclaim":
        this.exclaim(ws, sender, parsed.commentId, parsed.on);
        return;
      case "returnToLobby":
        await this.returnToLobby(ws, sender);
        return;
      case "playAgain":
        await this.playAgain(ws, sender);
        return;
    }
  }

  // ---- ゲームの進行（CLAUDE.md の「フェーズの進め方」） ----

  /** lobby: ホストが「はじめる」を押した */
  /** 退出していない参加者の数（切断中の人も数える。観戦している人は数えない） */
  private playerCount(): number {
    return (
      this.ctx.storage.sql
        .exec<{ n: number }>("SELECT COUNT(*) AS n FROM players")
        .toArray()[0]?.n ?? 0
    );
  }

  private async start(ws: WebSocket, sender: PlayerRow) {
    const room = this.readRoom();
    if (room?.phase !== "lobby") {
      send(ws, { type: "error", error: "もう始まっています" });
      return;
    }
    if (!sender.isHost) {
      send(ws, { type: "error", error: "ホストだけができます" });
      return;
    }
    // 1 人では始められない（画面でも「はじめる」を押せなくしている）
    if (!hasEnoughPlayers(this.playerCount())) {
      send(ws, { type: "error", error: `${MIN_PLAYERS} 人以上で始められます` });
      return;
    }
    // 「ホストが決める」でお題が空なら始められない（画面でも「はじめる」を押せなくしている）
    if (room.promptStyle === "host" && !room.customPrompt.trim()) {
      send(ws, { type: "error", error: "お題を入れてください" });
      return;
    }
    const prompt = pickPrompt(
      room.mode,
      room.promptStyle,
      room.customPrompt,
      null,
    );
    this.setPrompt(prompt);
    // 待機の「はじめる」では、いつも画面でお題の演出を出す（お題なしでも「なんでも」と出す）
    this.setPhase(
      "posting",
      postingDeadline(
        room.mode,
        Date.now(),
        showsPromptIntro("lobby", null, prompt),
      ),
    );
    this.recordGame("started");
    await this.commit();
  }

  /** posting: 撮った理由を受け取り、投稿を終える（もう一度送ると書き直す）。写真は先に HTTP でアップロードしておく */
  private async post(ws: WebSocket, sender: PlayerRow, reason: string) {
    const room = this.readRoom();
    if (room?.phase !== "posting") {
      send(ws, { type: "error", error: "いまは投稿できません" });
      return;
    }
    const hasPhoto =
      this.ctx.storage.sql
        .exec("SELECT 1 FROM posts WHERE author_id = ?", sender.id)
        .toArray().length > 0;
    if (!hasPhoto) {
      send(ws, { type: "error", error: "先に写真を送ってください" });
      return;
    }
    this.ctx.storage.sql.exec(
      "UPDATE posts SET reason = ? WHERE author_id = ?",
      reason,
      sender.id,
    );
    // 「選び直す」で投稿し直していたら、投稿し終えたことに戻す
    this.ctx.storage.sql.exec(
      "DELETE FROM posting_editing WHERE player_id = ?",
      sender.id,
    );
    // 全員（切断中の人も含む）が投稿し終えたら、制限時間を待たずに進む
    if (this.allPostingDone(room.mode)) this.enterCommenting(room);
    await this.commit();
  }

  /**
   * posting: 投稿し終えたあとで、写真とコメントを選び直すために戻る。投稿し直すまでは終えていないことにするので、
   * 全員がそろうのを待つ。前の投稿は残すので、制限時間が来たら（アイデアハックではホストが進めたら）、
   * 投稿し直している途中でも、前の投稿（選び直した写真は、もう送ってあればその写真）で進む
   */
  private async resumePosting(ws: WebSocket, sender: PlayerRow) {
    if (this.readRoom()?.phase !== "posting") {
      send(ws, { type: "error", error: "いまは選び直せません" });
      return;
    }
    const posted =
      this.ctx.storage.sql
        .exec(
          "SELECT 1 FROM posts WHERE author_id = ? AND reason IS NOT NULL",
          sender.id,
        )
        .toArray().length > 0;
    if (!posted) return;
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO posting_editing (player_id) VALUES (?)",
      sender.id,
    );
    await this.commit();
  }

  /** commenting: ほかの人の写真にコメントする（同じ写真にもう一度送ると書き直す） */
  private comment(
    ws: WebSocket,
    sender: PlayerRow,
    postId: PostId,
    text: string,
    point: CommentPoint | null,
  ) {
    const room = this.readRoom();
    if (room?.phase !== "commenting") {
      send(ws, { type: "error", error: "いまはコメントできません" });
      return;
    }
    const post = this.readGamePosts().find((p) => p.id === postId);
    if (!post || !commentsOnPhoto(room.mode, post.authorId, sender.id)) {
      send(ws, { type: "error", error: "その写真にはコメントできません" });
      return;
    }
    this.ctx.storage.sql.exec(
      `INSERT INTO comments (id, post_id, author_id, text, x, y, size) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (post_id, author_id) DO UPDATE
         SET text = excluded.text, x = excluded.x, y = excluded.y, size = excluded.size`,
      crypto.randomUUID(),
      postId,
      sender.id,
      text,
      point?.x ?? null,
      point?.y ?? null,
      point?.size ?? null,
    );
    // 自分のコメント（myComments）が変わるので送る。ほかの人に届く状態は変わらない
    this.broadcastState();
  }

  /** commenting: 前に書いたコメントを消す（書き直して空にしたとき） */
  private deleteComment(ws: WebSocket, sender: PlayerRow, postId: PostId) {
    if (this.readRoom()?.phase !== "commenting") {
      send(ws, { type: "error", error: "いまはコメントできません" });
      return;
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM comments WHERE post_id = ? AND author_id = ?",
      postId,
      sender.id,
    );
    // 自分のコメント（myComments）が変わるので送る。ほかの人に届く状態は変わらない
    this.broadcastState();
  }

  /**
   * commenting: いまコメントを書いている写真を覚え、みんなの進み具合に出す。
   * 画面が自動で送るので、受け付けないときもエラーは返さない
   */
  private viewPhoto(sender: PlayerRow, postId: PostId) {
    const room = this.readRoom();
    if (room?.phase !== "commenting") return;
    const post = this.readGamePosts().find((p) => p.id === postId);
    if (!post || !commentsOnPhoto(room.mode, post.authorId, sender.id)) return;
    if (this.readCommentingPhotos().get(sender.id) === postId) return;
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO commenting_photo (player_id, post_id) VALUES (?, ?)",
      sender.id,
      postId,
    );
    this.broadcastState();
  }

  /** commenting で、参加者がいまコメントを書いている写真 */
  private readCommentingPhotos(): Map<PlayerId, PostId> {
    return new Map(
      this.ctx.storage.sql
        .exec<{ player_id: string; post_id: string }>(
          "SELECT player_id, post_id FROM commenting_photo",
        )
        .toArray()
        .map((r) => [r.player_id, r.post_id]),
    );
  }

  /**
   * commenting: 書き終えたあとで、書き直すために戻る。書き終えていないことに戻すので、全員がそろうのを待つ。
   * 制限時間が来たら（アイデアハックではホストが進めたら）、書き直している途中でも、ほかのときと同じく進む
   */
  private async resumeCommenting(ws: WebSocket, sender: PlayerRow) {
    if (this.readRoom()?.phase !== "commenting") {
      send(ws, { type: "error", error: "いまは書き直せません" });
      return;
    }
    // コメントする写真がない人（はじめから終えたことにした人）には、書き直すものがない
    const room = this.readRoom();
    if (!room) return;
    if (photosToComment(room.mode, this.readGamePosts(), sender.id) === 0) {
      return;
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM commenting_done WHERE player_id = ?",
      sender.id,
    );
    await this.commit();
  }

  /** commenting: 最後の写真で「次へ」を押した（書き直しのときは、書き直し終えた） */
  private async finishCommenting(ws: WebSocket, sender: PlayerRow) {
    if (this.readRoom()?.phase !== "commenting") {
      send(ws, { type: "error", error: "いまはコメントのときではありません" });
      return;
    }
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO commenting_done (player_id) VALUES (?)",
      sender.id,
    );
    // 全員（切断中の人も含む）が終えたら、制限時間を待たずに進む
    if (this.allCommentingDone()) this.enterReveal();
    await this.commit();
  }

  /**
   * ホストの「次へ」。step は、押したときに画面に出ていた部屋の状態の step。
   * いまの step と違えば（2 回押した・ほかの理由で先に進んだ）、何もしない
   */
  private async advance(ws: WebSocket, sender: PlayerRow, step: number) {
    const room = this.readRoom();
    if (!room) return;
    if (!sender.isHost) {
      send(ws, { type: "error", error: "ホストだけができます" });
      return;
    }
    if (step !== room.step) return;
    // 「準備OK」を待っているあいだは、そろっていなくても進める（画面では、2 秒の長押しで送る）
    if (isAwaitingReady(room)) {
      const photoKeys = this.proceed(room);
      await this.commit();
      for (const key of photoKeys) await this.deletePhotoObject(key);
      return;
    }
    switch (room.phase) {
      case "posting":
      case "commenting":
        // 終わっていない人がいてもホストが進められるのは、制限時間のないアイデアハックだけ
        if (hasTimeLimit(room.mode)) {
          send(ws, {
            type: "error",
            error: "全員が終わるか、制限時間が来ると進みます",
          });
          return;
        }
        // アイデアハックの写真はホストの 1 枚だけなので、まだ投稿していなければ進めない
        if (
          room.phase === "posting" &&
          isSinglePhotoMode(room.mode) &&
          this.readGamePosts().length === 0
        ) {
          send(ws, { type: "error", error: "先に写真を投稿してください" });
          return;
        }
        if (room.phase === "posting") this.enterCommenting(room);
        else this.enterReveal();
        break;
      case "reveal": {
        const posts = this.readGamePosts();
        const post = posts[room.reveal.photoIndex];
        const totalComments = this.readComments().filter(
          (c) => c.postId === post?.id,
        ).length;
        const next = nextRevealProgress(room.reveal, totalComments);
        if (next) this.setRevealProgress(next);
        break;
      }
      case "lobby":
      case "result":
        send(ws, { type: "error", error: "いまは次へ進めません" });
        return;
    }
    await this.commit();
  }

  /**
   * 「準備OK」。reveal ではコメントを全部開いたあと、result ではホストが「もう一度」を選んだあとに押す。
   * step は、押したときに画面に出ていた部屋の状態の step。いまの step と違えば（押すのと同時に次に進んだ）、
   * 次の写真の「準備OK」にならないよう、何もしない
   */
  private async ready(ws: WebSocket, sender: PlayerRow, step: number) {
    const room = this.readRoom();
    if (!room || step !== room.step) return;
    if (!isAwaitingReady(room)) {
      send(ws, { type: "error", error: "いまは「準備OK」を押せません" });
      return;
    }
    this.markReady(sender.id);
    const photoKeys = this.proceedIfReady();
    await this.commit();
    for (const key of photoKeys ?? []) await this.deletePhotoObject(key);
  }

  /**
   * 「準備OK」の取り消し。step は ready と同じで、いまの step と違えば（押すのと同時に次に進んだ）何もしない。
   * 全員そろったら、押したときにすぐ次に進んでいるので、そろったあとに取り消されることはない
   */
  private async unready(ws: WebSocket, sender: PlayerRow, step: number) {
    const room = this.readRoom();
    if (!room || step !== room.step) return;
    if (!isAwaitingReady(room)) {
      send(ws, { type: "error", error: "いまは「準備OK」を取り消せません" });
      return;
    }
    this.ctx.storage.sql.exec(
      "DELETE FROM ready WHERE player_id = ?",
      sender.id,
    );
    await this.commit();
  }

  private markReady(playerId: PlayerId) {
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO ready (player_id) VALUES (?)",
      playerId,
    );
  }

  /**
   * 「準備OK」を待っていて、つながっている参加者が全員押していたら、次に進む（proceed）。進まなければ null。
   * reveal には制限時間がなく、切断中の人を待つと進めなくなるので、投稿・コメントと違って切断中の人は待たない。
   * result では、切れた人は少し待てば戻るか退出したことになる（leaveDisconnected）ので、それまで待つ
   * （もういない人を連れて、次のゲームを始めないように）。
   * そのため、押したときだけでなく、だれかが切断・退出したときにも呼ぶ。closing は閉じかけの接続
   */
  private proceedIfReady(closing?: WebSocket): string[] | null {
    const room = this.readRoom();
    if (!room || !isAwaitingReady(room)) return null;
    const waitingFor =
      room.phase === "result"
        ? this.readPlayers().map((p) => p.id)
        : this.connectedSockets(closing)
            .filter((c) => !c.watching)
            .map((c) => c.playerId);
    if (!everyoneDone(waitingFor, this.readReadyIds())) return null;
    return this.proceed(room, closing);
  }

  /**
   * 「準備OK」を待つのを終えて、次に進む。reveal なら次の写真（最後の写真なら result）、result なら次のゲーム。
   * SQLite だけを書き換える。呼んだあとで commit などをしてから、返した R2 のキーの写真を消す
   */
  private proceed(room: RoomInfo, closing?: WebSocket): string[] {
    if (room.phase === "result") {
      return this.beginNextGame(room, "posting", closing);
    }
    const next = nextPhotoProgress(room.reveal, this.readGamePosts().length);
    if (next) {
      this.setRevealProgress(next);
    } else {
      // 結果に進んだら、Discord の部屋では、ホストの画面が写真に虫眼鏡を重ねた画像を作って送ってくる。
      // それを VC のチャットに送る（claimResultPost と、Worker の POST /api/rooms/:roomId/result-images）
      this.setPhase("result", null);
      this.recordGame("finished");
    }
    return [];
  }

  /**
   * ホストの「ルームに戻る」。result（みんなの「準備OK」を待っているあいだも）と、
   * ゲームの途中（posting・commenting・reveal）の「中断」で選べる。どちらも、このゲームの写真とコメントを消して lobby に戻る
   */
  private async returnToLobby(ws: WebSocket, sender: PlayerRow) {
    const room = this.readRoom();
    if (!room || room.phase === "lobby") {
      send(ws, { type: "error", error: "いまはゲーム中ではありません" });
      return;
    }
    if (!sender.isHost) {
      send(ws, { type: "error", error: "ホストだけができます" });
      return;
    }
    const photoKeys = this.beginNextGame(room, "lobby");
    await this.commit();
    for (const key of photoKeys) await this.deletePhotoObject(key);
  }

  /**
   * result: ホストの「もう一度」。同じモード・お題の出し方で次のお題を決めて、みんなの「準備OK」を待つ
   * （ホストは押したことにする）。お題は始まるまで誰にも送らない
   */
  private async playAgain(ws: WebSocket, sender: PlayerRow) {
    const room = this.readResultForHost(ws, sender);
    // もう待っているときは、2 回押されたものとして何もしない
    if (!room || room.awaitingNextGame) return;
    // ほかの人が抜けて人数が足りなければできない（画面でも押せなくしている）
    if (!hasEnoughPlayers(this.playerCount())) {
      send(ws, { type: "error", error: "人数が足りません" });
      return;
    }
    // 決められなければ、部屋を何も変えずに終わる
    const decided = playAgainPrompt(room);
    if ("error" in decided) {
      send(ws, { type: "error", error: decided.error });
      return;
    }
    this.ctx.storage.sql.exec(
      `UPDATE room SET step = step + 1, awaiting_next_game = 1, next_prompt = ?
       WHERE id = 1`,
      decided.prompt,
    );
    this.markReady(sender.id);
    const photoKeys = this.proceedIfReady();
    await this.commit();
    for (const key of photoKeys ?? []) await this.deletePhotoObject(key);
  }

  /** result でホストが押したのなら、いまの部屋を返す。そうでなければエラーを返して null */
  private readResultForHost(ws: WebSocket, sender: PlayerRow): RoomInfo | null {
    const room = this.readRoom();
    if (room?.phase !== "result") {
      send(ws, { type: "error", error: "ゲームが終わってから選べます" });
      return null;
    }
    if (!sender.isHost) {
      send(ws, { type: "error", error: "ホストだけができます" });
      return null;
    }
    return room;
  }

  /**
   * result から、待機（to = lobby）か、同じ参加者・モードの次のゲーム（to = posting）に進む。
   * 前のゲームの写真・撮った理由・コメントは消す。R2 から消す写真のキーを返す（SQLite を書き換え終えてから消す）
   */
  private beginNextGame(
    room: RoomInfo,
    to: "lobby" | "posting",
    closing?: WebSocket,
  ): string[] {
    const photoKeys = this.ctx.storage.sql
      .exec<{ photo_key: string }>("SELECT photo_key FROM posts")
      .toArray()
      .map((r) => r.photo_key);
    this.ctx.storage.sql.exec("DELETE FROM posts");
    this.ctx.storage.sql.exec("DELETE FROM comments");
    this.ctx.storage.sql.exec("DELETE FROM exclamations");
    this.ctx.storage.sql.exec("DELETE FROM commenting_done");
    this.ctx.storage.sql.exec("DELETE FROM commenting_photo");
    this.ctx.storage.sql.exec("DELETE FROM posting_editing");
    // 前のゲームで抜けた人の写真とコメントも消えたので、名前とアバターもいらない
    this.ctx.storage.sql.exec("DELETE FROM left_players");
    // 「ルームに戻る」なら、お題は始めるときに決めるので消す
    const nextPrompt = to === "posting" ? room.nextPrompt : null;
    this.setPrompt(nextPrompt);
    // 「もう一度」でお題が変わったら、画面でお題の演出を出す
    this.setPhase(
      to,
      to === "posting"
        ? postingDeadline(
            room.mode,
            Date.now(),
            showsPromptIntro("result", room.prompt, nextPrompt),
          )
        : null,
    );
    // 次のゲームが始まるので、参加を希望している観戦者を参加者に移す
    this.promoteWatchers(closing);
    if (to === "posting") this.recordGame("started");
    return photoKeys;
  }

  /**
   * Bot（このアプリ）がサーバーに入っているかと、アクティビティを開いたチャンネルでの権限を Discord に確かめ、変わっていたら全員に送る。
   * VC のチャットに送れる部屋で、待機中だけ確かめる。短い間に何度も呼ばれたら、確かめずに終わる。
   * 確かめられなかったとき（Discord の不調など）は、前の結果のままにする
   */
  private async refreshBot() {
    const room = this.readRoom();
    if (!room?.discord?.canPost || !room.discord.guildId) return;
    if (room.phase !== "lobby") return;
    const config = discordConfig(this.env);
    if (!config) return;
    const now = Date.now();
    if (now - this.botCheckedAt < DISCORD_BOT_CHECK_INTERVAL_MS) return;
    this.botCheckedAt = now;
    const inGuild = await fetchBotInGuild(config, room.discord.guildId);
    const fetched = inGuild
      ? await fetchBotPermissions(config, room.discord.channelId)
      : null;
    if (this.deleted || inGuild === null) return;
    const before = this.readRoom()?.discord;
    if (!before) return;
    // 入っているのに権限を確かめられなかったときは、前の結果のままにする
    const permissions = inGuild ? (fetched ?? before.botPermissions) : null;
    if (
      before.botInGuild === inGuild &&
      JSON.stringify(before.botPermissions) === JSON.stringify(permissions)
    ) {
      return;
    }
    this.ctx.storage.sql.exec(
      "UPDATE room SET discord_bot_in_guild = ?, discord_bot_permissions = ? WHERE id = 1",
      inGuild ? 1 : 0,
      permissions && JSON.stringify(permissions),
    );
    this.broadcastState();
  }

  /**
   * reveal: リアクションを、押した人以外の全員に送る。保存はしない。誰が押したかも送らない。
   * 1 人が 1 秒に送れる数を超えた分や、reveal 以外で届いた分は、エラーも返さずに捨てる
   */
  private reaction(sender: PlayerRow, kind: ReactionKind) {
    if (this.readRoom()?.phase !== "reveal") return;
    const history = acceptReaction(
      this.reactionHistory.get(sender.id) ?? [],
      Date.now(),
    );
    if (!history) return;
    this.reactionHistory.set(sender.id, history);
    for (const ws of this.ctx.getWebSockets()) {
      const playerId = playerIdOf(ws);
      if (playerId && playerId !== sender.id) {
        send(ws, { type: "reaction", kind });
      }
    }
  }

  /** reveal: カジュアルで、全部開き終えた写真の、ほかの人のコメントに「！」をつけるか、取り消す。数は、すぐ全員の画面に出す */
  private exclaim(
    ws: WebSocket,
    sender: PlayerRow,
    commentId: CommentId,
    on: boolean,
  ) {
    const room = this.readRoom();
    if (
      !room ||
      !canExclaim(sender.id, commentId, {
        phase: room.phase,
        mode: room.mode,
        reveal: room.reveal,
        posts: this.readGamePosts(),
        comments: this.readComments(),
      })
    ) {
      send(ws, { type: "error", error: "いまは「！」をつけられません" });
      return;
    }
    this.ctx.storage.sql.exec(
      on
        ? "INSERT OR IGNORE INTO exclamations (comment_id, player_id) VALUES (?, ?)"
        : "DELETE FROM exclamations WHERE comment_id = ? AND player_id = ?",
      commentId,
      sender.id,
    );
    // 数（exclamations）と、自分がつけたか（exclaimed）が変わるので送る
    this.broadcastState();
  }

  /**
   * Alarm が動いた。Alarm は 1 つしかないので、フェーズの締め切り（制限時間）・部屋の後片付け・
   * 接続が切れたままの人を退出したことにする時刻・アクティビティを閉じたかを Discord に聞く時刻の、いちばん近い時刻に合わせてある。どの時刻が来たかは SQLite を見て決める
   */
  async alarm() {
    if (this.deleted) return;
    // デプロイなどで、接続が切れたことが知らされないまま動くことがあるので、いまの接続に合わせ直しておく
    await this.updateConnections();
    const room = this.readRoom();
    if (!room) return;
    const now = Date.now();
    const cleanupAt = cleanupTime(room.phase, room.resultAt, room.emptySince);
    if (cleanupAt !== null && cleanupAt <= now) {
      await this.cleanup(room);
      return;
    }
    await this.leaveDisconnected(now);
    if (this.deleted) return;
    this.checkActivityIfDue(now);
    if (room.deadline !== null && room.deadline <= now) {
      // 終わっていない人がいても進む（写真なし・コメントなしとして扱う）
      if (room.phase === "posting") this.enterCommenting(room);
      else if (room.phase === "commenting") this.enterReveal();
      await this.commit();
      return;
    }
    // どの時刻より早く動いたら、合わせ直す
    await this.syncAlarm();
  }

  /**
   * 待機とふりかえりで、接続が切れてから時間がたった人を、「退出」したことにする（disconnectLeaveTime）。
   * 1 人ずつ外し、そのたびに部屋の状態を読み直す（ホストが移ったり、部屋を片付けたり、次のゲームが始まったりするため）
   */
  private async leaveDisconnected(now: number) {
    while (!this.deleted) {
      const room = this.readRoom();
      if (!room) return;
      const away = this.longestAway();
      const at = disconnectLeaveTime(
        room.phase,
        away?.since ?? null,
        room.emptySince,
      );
      if (at === null || at > now) return;
      if (away?.watching) {
        await this.removeWatcher(
          away.id,
          CloseCode.InvalidSession,
          "接続が切れたので退出しました",
        );
        continue;
      }
      const player = this.readPlayers().find((p) => p.id === away?.id);
      if (!player) return;
      await this.removeFromRoom(
        player,
        room,
        CloseCode.InvalidSession,
        "接続が切れたので退出しました",
      );
    }
  }

  /**
   * Discord の部屋で、接続が切れた人がまだアクティビティを開いているかを、Discord に聞く時刻が来ていたら聞く。
   * Discord の返事が遅くても制限時間などが遅れないよう、返事は待たない
   */
  private checkActivityIfDue(now: number) {
    const discord = this.readRoom()?.discord;
    const at = this.nextActivityCheck(discord ?? null);
    if (!discord?.instanceId || at === null || at > now) return;
    this.ctx.storage.sql.exec(
      "UPDATE room SET discord_activity_checked_at = ? WHERE id = 1",
      now,
    );
    this.ctx.waitUntil(this.leaveClosedActivity(discord.instanceId));
  }

  /** 次に Discord に聞く時刻。Web 版の部屋か、接続が切れている人がいなければ null */
  private nextActivityCheck(discord: DiscordRoomInfo | null): number | null {
    if (!discord?.instanceId) return null;
    return earliest(
      ...this.awayPeople().map((p) =>
        activityCheckTime(p.since, discord.activityCheckedAt),
      ),
    );
  }

  /**
   * 接続が切れている人のうち、Discord でアクティビティを閉じた人を、「退出」したことにする。
   * 電波が切れただけの人などは、Discord の一覧に残っているので、そのまま待つ。確かめられなかったときも外さない
   */
  private async leaveClosedActivity(instanceId: string) {
    const config = discordConfig(this.env);
    const away = this.awayPeople();
    if (!config || away.length === 0) return;
    let users: string[];
    try {
      // 全員が閉じたら、インスタンスごとなくなる
      users = (await fetchActivityInstance(config, instanceId))?.users ?? [];
    } catch (e) {
      console.error(e);
      return;
    }
    for (const person of away) {
      if (this.deleted) return;
      if (!person.discordUserId || users.includes(person.discordUserId)) {
        continue;
      }
      // 聞いているあいだに戻ってきた人や、開き直した人は外さない
      const stillAway = this.awayPeople().some(
        (p) => p.id === person.id && p.since === person.since,
      );
      const room = this.readRoom();
      if (!stillAway || !room) continue;
      const reason = "アクティビティを退出しました";
      const player = this.readPlayers().find((p) => p.id === person.id);
      if (player) {
        await this.removeFromRoom(
          player,
          room,
          CloseCode.InvalidSession,
          reason,
        );
      } else {
        await this.removeWatcher(person.id, CloseCode.InvalidSession, reason);
      }
    }
  }

  /** 接続が切れている参加者・観戦者の全員（参加者が先）。discordUserId は Web 版では null */
  private awayPeople(): {
    id: PlayerId;
    discordUserId: string | null;
    since: number;
  }[] {
    return ["players", "watchers"].flatMap((table) =>
      this.ctx.storage.sql
        .exec<{
          id: string;
          discord_user_id: string | null;
          away_since: number;
        }>(
          `SELECT id, discord_user_id, away_since FROM ${table}
           WHERE away_since IS NOT NULL ORDER BY seq`,
        )
        .toArray()
        .map((r) => ({
          id: r.id,
          discordUserId: r.discord_user_id,
          since: r.away_since,
        })),
    );
  }

  /** 接続が切れている参加者・観戦者のうち、いちばん早く切れた人。全員つながっていれば null */
  private longestAway(): {
    id: PlayerId;
    since: number;
    watching: boolean;
  } | null {
    const row = this.ctx.storage.sql
      .exec<{ id: string; away_since: number; watching: number }>(
        `SELECT id, away_since, seq, 0 AS watching FROM players WHERE away_since IS NOT NULL
         UNION ALL
         SELECT id, away_since, seq, 1 AS watching FROM watchers WHERE away_since IS NOT NULL
         ORDER BY away_since, watching, seq LIMIT 1`,
      )
      .toArray()[0];
    return row
      ? { id: row.id, since: row.away_since, watching: row.watching === 1 }
      : null;
  }

  /**
   * 部屋を片付ける（apps/worker/CLAUDE.md の「後片付け」）。
   * R2 の写真を消し、ルーム ID を解放してから、部屋のデータを消し、最後に残っている接続を閉じる。
   * 途中で失敗したら例外のまま返し、Alarm を自動でやり直してもらう（部屋のデータは最後に消すので、やり直せる）
   */
  private async cleanup(
    room: RoomInfo,
    closeCode: number = CloseCode.InvalidSession,
    closeReason = "部屋がなくなりました",
  ) {
    const objectId = this.ctx.id.toString();
    await this.deleteRoomPhotos(objectId);
    await this.env.ROOM_REGISTRY.getByName("global").release(
      room.roomId,
      objectId,
    );
    // ここからはやり直さないので、このあとに届く接続やメッセージは受け付けない
    this.deleted = true;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        // 画面は InvalidSession で、部屋に戻れないことを知る（ほかの人がみんな退出したときは GameOver）
        ws.close(closeCode, closeReason);
      } catch {
        // すでに閉じている
      }
    }
  }

  /** この部屋の写真を R2 からすべて消す。DB に残っていない写真（選び直しで消し損ねたもの）も、キーの頭で探して消す */
  private async deleteRoomPhotos(objectId: string) {
    const prefix = roomPhotoPrefix(objectId);
    let cursor: string | undefined;
    for (;;) {
      const listed = await this.env.PHOTOS.list({ prefix, cursor });
      const keys = listed.objects.map((o) => o.key);
      // delete は 1 回に 1000 件まで。list も 1 回に 1000 件までしか返さない
      if (keys.length > 0) await this.env.PHOTOS.delete(keys);
      if (!listed.truncated) return;
      cursor = listed.cursor;
    }
  }

  /**
   * commenting に進む。撮った理由まで投稿し終えた写真だけをゲームに出し、見せる順をばらばらにする
   * （写真の並び順で投稿者が分からないように）
   */
  private enterCommenting(room: RoomInfo) {
    // 投稿し直している途中の人も、前の投稿で進む
    this.ctx.storage.sql.exec("DELETE FROM posting_editing");
    const finished = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM posts WHERE reason IS NOT NULL")
      .toArray();
    shuffle(finished).forEach((post, i) => {
      this.ctx.storage.sql.exec(
        "UPDATE posts SET display_order = ? WHERE id = ?",
        i,
        post.id,
      );
    });
    const posts = this.readGamePosts();
    const players = this.readPlayers();
    this.setPhase(
      "commenting",
      commentingDeadline(
        room.mode,
        Date.now(),
        players.map((p) => p.id),
        posts,
      ),
    );
    // コメントする写真がない人（ほかの人の写真がない人）は、はじめから終えたことにする
    this.markDoneIfNothingToComment(room.mode);
    if (this.allCommentingDone()) this.enterReveal();
  }

  /** commenting で、コメントする写真がない人（ほかの人の写真がない人）を、終えたことにする */
  private markDoneIfNothingToComment(mode: Mode) {
    const posts = this.readGamePosts();
    for (const player of this.readPlayers()) {
      if (photosToComment(mode, posts, player.id) === 0) {
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO commenting_done (player_id) VALUES (?)",
          player.id,
        );
      }
    }
  }

  /** reveal に進む。見せる写真が 1 枚もなければ、result に進む */
  private enterReveal() {
    if (this.readGamePosts().length === 0) this.setPhase("result", null);
    else this.setPhase("reveal", null);
  }

  /** フェーズを変える。step を 1 つ進め、reveal の位置ははじめに戻す。result になったら、その時刻を残す */
  private setPhase(phase: Phase, deadline: number | null) {
    this.ctx.storage.sql.exec(
      `UPDATE room SET phase = ?, deadline = ?, step = step + 1,
         reveal_photo_index = 0, reveal_opened = 0, reveal_reason_revealed = 0,
         reveal_awaiting_ready = 0, result_at = ?, result_posted = 0,
         awaiting_next_game = 0, next_prompt = NULL
       WHERE id = 1`,
      phase,
      deadline,
      phase === "result" ? Date.now() : null,
    );
    this.ctx.storage.sql.exec("DELETE FROM ready");
    // ゲームの途中で切断した人が、待機・ふりかえりに移ったとたんに抜けないよう、移ったときから数え直す
    if (leavesOnDisconnect(phase)) this.restartAwayTimers();
  }

  /**
   * 利用状況の統計を送る（ゲームが始まったときと、写真を見終わってふりかえりに進んだとき）。
   * いまの参加者をその場で読み、送るのは裏で行う（ゲームは待たない）。観戦している人は数えない
   */
  private recordGame(kind: "started" | "finished") {
    const hashKey = telemetryHashKey(this.env);
    const room = this.readRoom();
    if (!hashKey || !room) return;
    const devices = new Map(
      this.connectedSockets().map(({ ws, playerId }) => {
        const attachment = attachmentOf(ws);
        return [
          playerId,
          attachment && "playerId" in attachment ? attachment.device : null,
        ];
      }),
    );
    const players = this.ctx.storage.sql
      .exec<{
        id: string;
        is_host: number;
        discord_user_id: string | null;
        client_id: string | null;
      }>(
        "SELECT id, is_host, discord_user_id, client_id FROM players ORDER BY seq",
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        isHost: r.is_host === 1,
        discordUserId: r.discord_user_id,
        clientId: r.client_id,
        device: devices.get(r.id) ?? null,
      }));
    const game = {
      edition: room.discord ? ("discord" as const) : ("web" as const),
      mode: room.mode,
      players,
    };
    this.ctx.waitUntil(sendTelemetry(kind, game, hashKey));
  }

  /** 接続が切れている人の、切れた時刻をいまにする（退出したことにするまでの時間を、はじめから数え直す） */
  private restartAwayTimers() {
    for (const table of ["players", "watchers"]) {
      this.ctx.storage.sql.exec(
        `UPDATE ${table} SET away_since = ? WHERE away_since IS NOT NULL`,
        Date.now(),
      );
    }
  }

  /** result で、みんなの「準備OK」を待つのをやめて、ホストが「もう一度」を選ぶ前に戻す */
  private cancelNextGame() {
    this.ctx.storage.sql.exec(
      "UPDATE room SET step = step + 1, awaiting_next_game = 0, next_prompt = NULL WHERE id = 1",
    );
    this.ctx.storage.sql.exec("DELETE FROM ready");
  }

  /** ゲームのあいだのお題を変える */
  private setPrompt(prompt: string | null) {
    this.ctx.storage.sql.exec(
      "UPDATE room SET prompt = ? WHERE id = 1",
      prompt,
    );
  }

  /** reveal でいまどこまで開いたかを変える。step を 1 つ進め、「準備OK」を押した人をはじめに戻す */
  private setRevealProgress(progress: RevealProgress) {
    this.ctx.storage.sql.exec(
      `UPDATE room SET step = step + 1,
         reveal_photo_index = ?, reveal_opened = ?, reveal_reason_revealed = ?,
         reveal_awaiting_ready = ?
       WHERE id = 1`,
      progress.photoIndex,
      progress.openedComments,
      progress.reasonRevealed ? 1 : 0,
      progress.awaitingReady ? 1 : 0,
    );
    this.ctx.storage.sql.exec("DELETE FROM ready");
  }

  /** 部屋の状態を変えたあとに呼ぶ。Alarm を締め切りに合わせ、全員に部屋の状態を送る */
  private async commit() {
    await this.syncAlarm();
    this.broadcastState();
  }

  /**
   * Alarm を、いまのフェーズの締め切り・部屋の後片付け・接続が切れたままの人を退出したことにする時刻・
   * アクティビティを閉じたかを Discord に聞く時刻の、いちばん近い時刻に合わせる。
   * Alarm は 1 つしかないので、時刻は SQLite（deadline・result_at・empty_since・players の away_since）を正とする
   */
  private async syncAlarm() {
    const room = this.readRoom();
    const at = room
      ? earliest(
          room.deadline,
          cleanupTime(room.phase, room.resultAt, room.emptySince),
          disconnectLeaveTime(
            room.phase,
            this.longestAway()?.since ?? null,
            room.emptySince,
          ),
          this.nextActivityCheck(room.discord),
        )
      : null;
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }

  /**
   * つながっている人が変わったあとに呼ぶ。参加者・観戦者ごとの接続が切れた時刻と、全員の接続が切れた時刻を残して、Alarm を合わせる。
   * つながったら、時刻を消す。closing は閉じかけの接続で、つながっている人に数えない
   */
  private async updateConnections(closing?: WebSocket) {
    const room = this.readRoom();
    if (!room) return;
    const sockets = this.connectedSockets(closing);
    const connectedIds = new Set(sockets.map((s) => s.playerId));
    const people = [
      ...this.readPlayers().map((p) => ({ table: "players", id: p.id })),
      ...this.readWatchers().map((w) => ({ table: "watchers", id: w.id })),
    ];
    for (const { table, id } of people) {
      if (connectedIds.has(id)) {
        this.ctx.storage.sql.exec(
          `UPDATE ${table} SET away_since = NULL WHERE id = ?`,
          id,
        );
      } else {
        this.ctx.storage.sql.exec(
          `UPDATE ${table} SET away_since = ? WHERE id = ? AND away_since IS NULL`,
          Date.now(),
          id,
        );
      }
    }
    const anyoneConnected = sockets.length > 0;
    if (anyoneConnected && room.emptySince !== null) {
      // 誰もつながっていなかった部屋に人が来た。ほかの人も戻ってくるところかもしれないので、いまから数え直す
      this.restartAwayTimers();
      this.ctx.storage.sql.exec(
        "UPDATE room SET empty_since = NULL WHERE id = 1",
      );
    } else if (!anyoneConnected && room.emptySince === null) {
      this.ctx.storage.sql.exec(
        "UPDATE room SET empty_since = ? WHERE id = 1",
        Date.now(),
      );
    }
    await this.syncAlarm();
  }

  /**
   * 写真を出す人が全員（切断中の人も含む）、写真と撮った理由を投稿し終えたか（「選び直す」で投稿し直している人は、まだ）。
   * アイデアハックでは、写真を出すのはホストだけ（postingPlayerIds）
   */
  private allPostingDone(mode: Mode): boolean {
    const editing = this.readPostingEditingIds();
    return everyoneDone(
      postingPlayerIds(mode, this.readPlayers()),
      new Set(
        this.readGamePosts()
          .map((p) => p.authorId)
          .filter((id) => !editing.has(id)),
      ),
    );
  }

  /** posting で、「選び直す」を押して投稿し直している参加者 */
  private readPostingEditingIds(): Set<PlayerId> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ player_id: string }>("SELECT player_id FROM posting_editing")
        .toArray()
        .map((r) => r.player_id),
    );
  }

  /** 全員（切断中の人も含む）が、最後の写真で「次へ」を押したか */
  private allCommentingDone(): boolean {
    return everyoneDone(
      this.readPlayers().map((p) => p.id),
      new Set(
        this.ctx.storage.sql
          .exec<{ player_id: string }>("SELECT player_id FROM commenting_done")
          .toArray()
          .map((r) => r.player_id),
      ),
    );
  }

  /** 待機画面でだけできる操作 */
  private async lobbyAction(
    ws: WebSocket,
    sender: PlayerRow,
    parsed: Extract<
      ClientMessage,
      {
        type:
          | "rename"
          | "setMode"
          | "setPromptStyle"
          | "setCustomPrompt"
          | "setChannelPost";
      }
    >,
  ) {
    if (!this.inLobby()) {
      send(ws, { type: "error", error: "ゲームが始まったあとはできません" });
      return;
    }
    switch (parsed.type) {
      case "setChannelPost":
        if (!sender.isHost) {
          send(ws, { type: "error", error: "ホストだけができます" });
          return;
        }
        if (!this.readRoom()?.discord?.canPost) {
          send(ws, {
            type: "error",
            error: "この部屋では VC のチャットに送れません",
          });
          return;
        }
        this.ctx.storage.sql.exec(
          "UPDATE room SET channel_post = ? WHERE id = 1",
          parsed.enabled ? 1 : 0,
        );
        this.broadcastState();
        // オンにしたら、Bot がサーバーに入っているかと、権限も確かめ直す
        if (parsed.enabled) await this.refreshBot();
        return;
      case "setMode":
        if (!sender.isHost) {
          send(ws, { type: "error", error: "ホストだけができます" });
          return;
        }
        // お題の出し方は、そのモードのはじめの出し方に戻す。ホストが書いたお題は消さない
        this.ctx.storage.sql.exec(
          "UPDATE room SET mode = ?, prompt_style = ? WHERE id = 1",
          parsed.mode,
          DEFAULT_PROMPT_STYLE[parsed.mode],
        );
        this.broadcastState();
        return;
      case "setPromptStyle":
        if (!sender.isHost) {
          send(ws, { type: "error", error: "ホストだけができます" });
          return;
        }
        this.ctx.storage.sql.exec(
          "UPDATE room SET prompt_style = ? WHERE id = 1",
          parsed.style,
        );
        this.broadcastState();
        return;
      case "setCustomPrompt":
        if (!sender.isHost) {
          send(ws, { type: "error", error: "ホストだけができます" });
          return;
        }
        this.ctx.storage.sql.exec(
          "UPDATE room SET custom_prompt = ? WHERE id = 1",
          parsed.text,
        );
        // ホストが書いたお題は lobby ではホストにしか入れない。ほかの人に届く状態は変わらない
        this.broadcastState();
        return;
      case "rename":
        this.ctx.storage.sql.exec(
          "UPDATE players SET name = ? WHERE id = ?",
          parsed.name,
          sender.id,
        );
        this.broadcastState();
        return;
    }
  }

  /** ホストの「ホストを譲渡」。待機中だけでなく、ゲームの途中でもできる */
  private async transferHost(
    ws: WebSocket,
    sender: PlayerRow,
    targetId: PlayerId,
  ) {
    const target = this.hostActionTarget(ws, sender, targetId);
    if (!target) return;
    this.ctx.storage.sql.exec(
      "UPDATE players SET is_host = CASE WHEN id = ? THEN 1 ELSE 0 END",
      target.id,
    );
    const photoKeys = this.dropNonHostPosts();
    this.broadcastState();
    for (const key of photoKeys) await this.deletePhotoObject(key);
  }

  /**
   * 待機中の、参加と観戦の切り替え。ID・トークン・接続は変わらないので、つなぎ直さなくてよい。
   * - watch: 参加者が観戦に移る。ホストなら、つながっている人にホストを移す（参加に戻っても、ホストには戻らない）。
   *   参加を希望している観戦者なら、希望を取り消す
   * - play: 観戦者が、参加を希望する。空きがあれば、すぐ参加者になる
   */
  private async switchWatching(ws: WebSocket, to: "watch" | "play") {
    const id = playerIdOf(ws);
    const player = this.senderOf(ws);
    const watcher = this.readWatchers().find((w) => w.id === id);
    if (!player && !watcher) {
      send(ws, { type: "error", error: "この部屋の参加者ではありません" });
      return;
    }
    if (!this.inLobby()) {
      send(ws, { type: "error", error: "ゲームが始まったあとはできません" });
      return;
    }
    if (watcher) {
      // もう希望しているときにもう一度送られても、希望した順は変えない
      this.ctx.storage.sql.exec(
        "UPDATE watchers SET waiting_since = ? WHERE id = ?",
        to === "play" ? (watcher.waitingSince ?? Date.now()) : null,
        watcher.id,
      );
    } else if (player && to === "watch") {
      this.ctx.storage.sql.exec(
        `INSERT INTO watchers (id, token, discord_user_id, name, avatar_url, avatar, client_id)
         SELECT id, token, discord_user_id, name, avatar_url, avatar, client_id FROM players WHERE id = ?`,
        player.id,
      );
      this.ctx.storage.sql.exec("DELETE FROM players WHERE id = ?", player.id);
      if (player.isHost) {
        const next = nextHost(
          this.readPlayers(),
          new Set(this.connectedSockets().map((c) => c.playerId)),
        );
        this.ctx.storage.sql.exec(
          "UPDATE players SET is_host = 1 WHERE id = ?",
          next,
        );
      }
    }
    this.promoteWatchers();
    await this.commit();
  }

  /** ホストが「このルームでの再参加を許可しない」でキックした人か */
  private isBanned(key: string): boolean {
    return (
      this.ctx.storage.sql
        .exec("SELECT 1 FROM bans WHERE key = ?", key)
        .toArray().length > 0
    );
  }

  /** 参加者か観戦者を、この部屋がなくなるまで入れないようにする。部屋から外す前に呼ぶ */
  private ban(id: PlayerId) {
    const row = this.ctx.storage.sql
      .exec<{ discord_user_id: string | null; client_id: string | null }>(
        `SELECT discord_user_id, client_id FROM players WHERE id = ?1
         UNION ALL SELECT discord_user_id, client_id FROM watchers WHERE id = ?1`,
        id,
      )
      .toArray()[0];
    const key = row?.discord_user_id
      ? banKey({ discordUserId: row.discord_user_id })
      : row?.client_id
        ? banKey({ clientId: row.client_id })
        : null;
    if (key) {
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO bans (key) VALUES (?)",
        key,
      );
    }
  }

  /**
   * アイデアハックの posting で、ホストが変わったときに呼ぶ。写真を出すのはホストだけなので、前のホストが出した写真
   * （まだ誰にも見せていない）を消し、新しいホストに出してもらう。R2 から消す写真のキーを返す
   * （ホストが抜けたときは、抜けた人の写真は removeFromRoom で消える）
   */
  private dropNonHostPosts(): string[] {
    const room = this.readRoom();
    if (room?.phase !== "posting" || !isSinglePhotoMode(room.mode)) return [];
    const keys = this.ctx.storage.sql
      .exec<{ photo_key: string }>(
        "SELECT photo_key FROM posts WHERE author_id NOT IN (SELECT id FROM players WHERE is_host = 1)",
      )
      .toArray()
      .map((r) => r.photo_key);
    this.ctx.storage.sql.exec(
      "DELETE FROM posts WHERE author_id NOT IN (SELECT id FROM players WHERE is_host = 1)",
    );
    this.ctx.storage.sql.exec(
      "DELETE FROM posting_editing WHERE player_id NOT IN (SELECT id FROM players WHERE is_host = 1)",
    );
    return keys;
  }

  /**
   * ホストの「部屋からキック」。待機中だけでなく、ゲームの途中でもできる。
   * ゲームの途中では「退出」と同じく、外した人の写真・コメントを消すか残すかを決め、残った人で進める（removeFromRoom）。
   * 待機中は、観戦している人もキックできる（観戦に移って、キックを避けられないように）。
   * ban なら、その人を、この部屋がなくなるまで入れないようにする
   */
  private async kick(
    ws: WebSocket,
    sender: PlayerRow,
    targetId: PlayerId,
    ban: boolean,
  ) {
    const room = this.readRoom();
    if (!room) return;
    const watcher =
      sender.isHost && room.phase === "lobby"
        ? this.readWatchers().find((w) => w.id === targetId)
        : undefined;
    if (watcher) {
      if (ban) this.ban(watcher.id);
      await this.removeWatcher(
        watcher.id,
        CloseCode.Kicked,
        "部屋から外されました",
      );
      return;
    }
    const target = this.hostActionTarget(ws, sender, targetId);
    if (!target) return;
    if (ban) this.ban(target.id);
    if (room.phase === "lobby") {
      this.deletePlayer(target, CloseCode.Kicked, "部屋から外されました");
      await this.updateConnections();
      return;
    }
    await this.removeFromRoom(
      target,
      room,
      CloseCode.Kicked,
      "部屋から外されました",
    );
  }

  /**
   * ホストだけができる操作の相手を探す。送った人がホストでない・相手が自分・相手がいないときは、
   * エラーを返して null にする
   */
  private hostActionTarget(
    ws: WebSocket,
    sender: PlayerRow,
    targetId: PlayerId,
  ): PlayerRow | null {
    if (!sender.isHost) {
      send(ws, { type: "error", error: "ホストだけができます" });
      return null;
    }
    const target = this.readPlayers().find((p) => p.id === targetId);
    if (!target || target.id === sender.id) {
      send(ws, { type: "error", error: "その参加者はいません" });
      return null;
    }
    return target;
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    try {
      ws.close(code, reason);
    } catch {
      // すでに閉じている
    }
    await this.connectionLost(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.connectionLost(ws);
  }

  /** 接続が切れたとき。ws は閉じかけの接続 */
  private async connectionLost(ws: WebSocket) {
    if (this.deleted) return;
    // Discord の部屋でホストが閉じたら、ほかの人にホストを移す
    const droppedKeys = this.handOverHostIfAway(ws);
    // 切れた人だけが「準備OK」を押していなかったら、待たずに進む（制限時間や後片付けの時刻も合わせる）
    const photoKeys = this.proceedIfReady(ws);
    if (photoKeys) await this.syncAlarm();
    // 切れた人を「切断中」にして、ほかの人に知らせる。待機とふりかえりでは「切断中」を出さず、
    // 切れたままなら退出したことにする（時刻は updateConnections で残し、Alarm で leaveDisconnected を呼ぶ）
    this.broadcastState(ws);
    await this.updateConnections(ws);
    for (const key of [...droppedKeys, ...(photoKeys ?? [])]) {
      await this.deletePhotoObject(key);
    }
  }

  /** トークンで参加者（か観戦者）を見分け、この接続をその人のものにする（再接続も同じ） */
  private async hello(
    ws: WebSocket,
    token: SessionToken,
    device: DeviceInfo | undefined,
  ) {
    const person =
      this.findPlayerByToken(token) ?? this.findWatcherByToken(token);
    if (!person) {
      ws.close(CloseCode.InvalidSession, "この部屋の参加者ではありません");
      return;
    }
    // 同じ人の古い接続（別のタブなど）は閉じて、新しい接続を残す
    for (const other of this.ctx.getWebSockets()) {
      if (other !== ws && playerIdOf(other) === person.id) {
        other.close(CloseCode.Replaced, "別の画面でつながりました");
      }
    }
    ws.serializeAttachment({
      playerId: person.id,
      device,
    } satisfies Attachment);
    // ホストが閉じたまま、ひとりきりだった部屋に人が来たときも、ホストを移す（Discord の部屋だけ）
    const droppedKeys = this.handOverHostIfAway();
    // 参加を希望している観戦者が、待機中に開き直したら、空きがあれば入れる
    if (this.inLobby()) this.promoteWatchers();
    this.broadcastState();
    await this.updateConnections();
    for (const key of droppedKeys) await this.deletePhotoObject(key);
  }

  /**
   * 参加者が決まっている接続の全員に、それぞれに向けた部屋の状態を送る。
   * closing は閉じかけの接続で、つながっている人に数えない
   */
  private broadcastState(closing?: WebSocket) {
    const room = this.readRoom();
    if (!room) return;
    const sockets = this.connectedSockets(closing);
    const data: RoomData = {
      roomId: room.roomId,
      phase: room.phase,
      mode: room.mode,
      promptStyle: room.promptStyle,
      customPrompt: room.customPrompt,
      prompt: room.prompt,
      players: this.readPlayers(),
      leftPlayers: this.readLeftPlayers(),
      watchers: this.readWatchers().map((w) => ({
        id: w.id,
        name: w.name,
        avatarUrl: w.avatarUrl,
        waiting: w.waitingSince !== null,
      })),
      connectedIds: new Set(
        sockets.filter((s) => !s.watching).map((s) => s.playerId),
      ),
      step: room.step,
      deadline: room.deadline,
      posts: this.readGamePosts(),
      comments: this.readComments(),
      postingEditingIds: this.readPostingEditingIds(),
      commentingDoneIds: new Set(
        this.ctx.storage.sql
          .exec<{ player_id: string }>("SELECT player_id FROM commenting_done")
          .toArray()
          .map((r) => r.player_id),
      ),
      commentingPhotos: this.readCommentingPhotos(),
      readyIds: this.readReadyIds(),
      reveal: room.phase === "reveal" ? room.reveal : null,
      awaitingNextGame: room.awaitingNextGame,
      discord: room.discord && {
        canPost: room.discord.canPost,
        postToChannel: room.discord.postToChannel,
        botInGuild: room.discord.botInGuild,
        botPermissions: room.discord.botPermissions,
      },
    };
    // 観戦している人にも、その人に向けた状態（reveal と result の写真だけ）を送る
    for (const { ws, playerId } of sockets) {
      send(ws, { type: "state", state: roomStateFor(playerId, data) });
    }
  }

  /**
   * 参加者か観戦者が決まっている（hello を済ませた）接続。closing は閉じかけの接続で、入れない。
   * 退出・キックで閉じた接続もまだ残っていることがあるので、参加者・観戦者がいなくなった接続も入れない
   */
  private connectedSockets(closing?: WebSocket): Connection[] {
    const playerIds = new Set(this.readPlayers().map((p) => p.id));
    const watcherIds = new Set(this.readWatchers().map((w) => w.id));
    return this.ctx.getWebSockets().flatMap((ws): Connection[] => {
      if (ws === closing) return [];
      const playerId = playerIdOf(ws);
      if (!playerId) return [];
      if (playerIds.has(playerId)) return [{ ws, playerId, watching: false }];
      if (watcherIds.has(playerId)) return [{ ws, playerId, watching: true }];
      return [];
    });
  }

  // ---- SQLite ----

  private inLobby(): boolean {
    return this.readRoom()?.phase === "lobby";
  }

  /** この接続の参加者。hello の前や、消された参加者なら null */
  private senderOf(ws: WebSocket): PlayerRow | null {
    const playerId = playerIdOf(ws);
    if (!playerId) return null;
    return this.readPlayers().find((p) => p.id === playerId) ?? null;
  }

  /** 「準備OK」を押した参加者 */
  private readReadyIds(): Set<PlayerId> {
    return new Set(
      this.ctx.storage.sql
        .exec<{ player_id: string }>("SELECT player_id FROM ready")
        .toArray()
        .map((r) => r.player_id),
    );
  }

  private readRoom(): RoomInfo | null {
    const row = this.ctx.storage.sql
      .exec<RoomRow>(
        `SELECT room_id, phase, mode, prompt_style, custom_prompt, prompt, step, deadline,
           reveal_photo_index, reveal_opened, reveal_reason_revealed, reveal_awaiting_ready,
           result_at, empty_since, discord_instance_id, discord_activity_checked_at,
           discord, discord_channel_id, discord_guild_id, discord_can_post, channel_post,
           discord_bot_in_guild, discord_bot_permissions, result_posted, awaiting_next_game, next_prompt
         FROM room WHERE id = 1`,
      )
      .toArray()[0];
    return row
      ? {
          roomId: row.room_id,
          phase: row.phase as Phase,
          mode: row.mode as Mode,
          promptStyle: row.prompt_style as PromptStyle,
          customPrompt: row.custom_prompt,
          prompt: row.prompt,
          step: row.step,
          deadline: row.deadline,
          reveal: {
            photoIndex: row.reveal_photo_index,
            openedComments: row.reveal_opened,
            reasonRevealed: row.reveal_reason_revealed === 1,
            awaitingReady: row.reveal_awaiting_ready === 1,
          },
          resultAt: row.result_at,
          emptySince: row.empty_since,
          awaitingNextGame: row.awaiting_next_game === 1,
          nextPrompt: row.next_prompt,
          discord:
            row.discord === 1 && row.discord_channel_id
              ? {
                  channelId: row.discord_channel_id,
                  instanceId: row.discord_instance_id,
                  activityCheckedAt: row.discord_activity_checked_at,
                  guildId: row.discord_guild_id,
                  canPost: row.discord_can_post === 1,
                  postToChannel: row.channel_post === 1,
                  botInGuild:
                    row.discord_bot_in_guild === null
                      ? null
                      : row.discord_bot_in_guild === 1,
                  botPermissions: row.discord_bot_permissions
                    ? DiscordBotPermissionsSchema.parse(
                        JSON.parse(row.discord_bot_permissions),
                      )
                    : null,
                }
              : null,
          resultPosted: row.result_posted === 1,
        }
      : null;
  }

  /**
   * ゲームに出す投稿（撮った理由まで投稿し終えたもの）。commenting からは見せる順（ばらばらにした順）に並ぶ。
   * 写真だけで終わった投稿は入れない
   */
  private readGamePosts(): PostRow[] {
    return this.ctx.storage.sql
      .exec<{ id: string; author_id: string; reason: string }>(
        `SELECT id, author_id, reason FROM posts
         WHERE reason IS NOT NULL ORDER BY display_order`,
      )
      .toArray()
      .map((r) => ({ id: r.id, authorId: r.author_id, reason: r.reason }));
  }

  /** コメント。書かれた順 */
  private readComments(): CommentRow[] {
    const exclaimedBy = new Map<CommentId, PlayerId[]>();
    for (const r of this.ctx.storage.sql.exec<{
      comment_id: string;
      player_id: string;
    }>("SELECT comment_id, player_id FROM exclamations")) {
      const ids = exclaimedBy.get(r.comment_id) ?? [];
      exclaimedBy.set(r.comment_id, [...ids, r.player_id]);
    }
    return this.ctx.storage.sql
      .exec<{
        id: string;
        post_id: string;
        author_id: string;
        text: string;
        x: number | null;
        y: number | null;
        size: string | null;
      }>(
        "SELECT id, post_id, author_id, text, x, y, size FROM comments ORDER BY seq",
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        postId: r.post_id,
        authorId: r.author_id,
        text: r.text,
        exclaimedBy: exclaimedBy.get(r.id) ?? [],
        point:
          r.x !== null && r.y !== null
            ? {
                x: r.x,
                y: r.y,
                // 大きさの列を足す前に書かれたコメントは NULL なので、中にする
                size:
                  MagnifierSizeSchema.safeParse(r.size).data ??
                  DEFAULT_MAGNIFIER_SIZE,
              }
            : null,
      }));
  }

  private readPlayers(): PlayerRow[] {
    return this.ctx.storage.sql
      .exec<PlayerSqlRow>(
        "SELECT id, token, name, is_host, avatar, avatar_url FROM players ORDER BY seq",
      )
      .toArray()
      .map(toPlayerRow);
  }

  /** 観戦している人。観戦を始めた順 */
  private readWatchers(): WatcherRow[] {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        token: string;
        name: string;
        avatar: number | null;
        avatar_url: string | null;
        discord_user_id: string | null;
        client_id: string | null;
        waiting_since: number | null;
      }>(
        `SELECT id, token, name, avatar, avatar_url, discord_user_id, client_id, waiting_since
         FROM watchers ORDER BY seq`,
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        token: r.token,
        name: r.name,
        avatar: r.avatar,
        avatarUrl: r.avatar_url,
        discordUserId: r.discord_user_id,
        clientId: r.client_id,
        waitingSince: r.waiting_since,
      }));
  }

  /** ひっくり返し・結果のあいだに抜けた人。抜けた順 */
  private readLeftPlayers(): LeftPlayerRow[] {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        name: string;
        avatar: number;
        avatar_url: string | null;
      }>("SELECT id, name, avatar, avatar_url FROM left_players ORDER BY rowid")
      .toArray()
      .map((r) => ({
        id: r.id,
        name: r.name,
        avatar: r.avatar,
        avatarUrl: r.avatar_url,
      }));
  }

  private findPlayerByToken(token: SessionToken): PlayerRow | null {
    const row = this.ctx.storage.sql
      .exec<PlayerSqlRow>(
        "SELECT id, token, name, is_host, avatar, avatar_url FROM players WHERE token = ?",
        token,
      )
      .toArray()[0];
    return row ? toPlayerRow(row) : null;
  }

  /** 観戦している人。トークンが観戦者のものでなければ null */
  private findWatcherByToken(token: SessionToken): { id: PlayerId } | null {
    const row = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM watchers WHERE token = ?", token)
      .toArray()[0];
    return row ? { id: row.id } : null;
  }
}

/** bans に入れる、人を見分けるキー。Discord ではユーザー ID、Web 版ではブラウザごとの ID を使う */
function banKey(
  person: { discordUserId: string } | { clientId: string },
): string {
  return "discordUserId" in person
    ? `discord:${person.discordUserId}`
    : `client:${person.clientId}`;
}

function toPlayerRow(row: PlayerSqlRow): PlayerRow {
  return {
    id: row.id,
    token: row.token,
    name: row.name,
    isHost: row.is_host === 1,
    avatar: row.avatar,
    avatarUrl: row.avatar_url,
  };
}
