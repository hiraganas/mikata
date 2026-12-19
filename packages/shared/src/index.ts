import { z } from "zod";

// フェーズ名は CLAUDE.md の「必ず作る機能（MVP）」に合わせている。
export const PhaseSchema = z.enum([
  "lobby",
  "posting",
  "commenting",
  "reveal",
  "result",
]);

export type Phase = z.infer<typeof PhaseSchema>;

/** ルーム ID。先頭が 0 でない 6 桁の数字の文字列（100000〜999999。例: "482915"） */
export const RoomIdSchema = z.string().regex(/^[1-9]\d{5}$/);

export type RoomId = z.infer<typeof RoomIdSchema>;

/**
 * Discord の部屋の ID。"d" と 32 桁の 16 進数（推測できない乱数）。
 * Discord では同じアクティビティのインスタンスの人が自動で同じ部屋に入るので、画面には出さない。
 * Web 版の参加（6 桁のルーム ID を入れる）では入れない
 */
export const DiscordRoomIdSchema = z.string().regex(/^d[0-9a-f]{32}$/);

/** 部屋の ID。Web 版の 6 桁のルーム ID か、Discord の部屋の ID */
export const AnyRoomIdSchema = z.union([RoomIdSchema, DiscordRoomIdSchema]);

/** POST /api/rooms（部屋を作る）と GET /api/rooms/:roomId（部屋があるか）のレスポンス */
export const RoomResponseSchema = z.object({ roomId: AnyRoomIdSchema });

export type RoomResponse = z.infer<typeof RoomResponseSchema>;

/** Web 版の 1 部屋に入れる人数の上限（ホストを含む）。Discord の部屋は DISCORD_ROOM_CAPACITY */
export const ROOM_CAPACITY = 6;

/**
 * Discord の 1 部屋に入れる人数の上限（ホストを含む。観戦している人は数えない）。
 * VC のチャットには写真ごとの Embed を 1 つのメッセージで送るので、Discord の上限（10 個）を超えないようにする
 */
export const DISCORD_ROOM_CAPACITY = 8;

/**
 * ゲームを始められる人数の下限（ホストを含む）。1 人ではコメントする写真がなく、ゲームにならないため。
 * 切断中の人も数える。観戦している人（Discord）は数えない
 */
export const MIN_PLAYERS = 2;

/** 参加者の数で、ゲームを始められるか（「はじめる」と「もう一度」） */
export const hasEnoughPlayers = (playerCount: number): boolean =>
  playerCount >= MIN_PLAYERS;

/**
 * アバターのイラストの数（apps/web/src/assets/avatars の 01〜06）。
 * Web 版では、同じ部屋で重ならないよう、参加したときにサーバーが空いているものを選ぶので、ROOM_CAPACITY 以上にしておく。
 * Discord の部屋は定員のほうが多いので、7 人目からは重なる（ふだんは Discord のアイコンを出す）
 */
export const AVATAR_COUNT = 6;

// ---- 入力された文の下ごしらえ ----

/**
 * 画面に見えない文字。見た目がほかの人と同じ名前を作ったり、名前のあとに続く文の向きを変えたりできるので、入力から除く。
 * 制御文字、文字の向きを変える文字や幅のない文字（Default_Ignorable_Code_Point）、行と段落の区切り、点字の空白（U+2800）。
 * 次のものは、見た目を決めるのに要るので残す: 改行、絵文字をつなぐ文字と旗の絵文字に使う文字（Emoji_Component）、
 * 絵文字や漢字の字形を選ぶ文字（Variation_Selector）
 */
const INVISIBLE_CHARACTERS =
  /(?!\n|\p{Emoji_Component}|\p{Variation_Selector})[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]/gu;

/** 目に見える文字（空白と、上で残した文字だけでは、何も見えない） */
const VISIBLE_CHARACTER =
  /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u2800]/u;

/** 人が書いた文から、見えない文字を除く。見える文字が 1 つもなければ空にする */
export function cleanText(text: string): string {
  const cleaned = text.replace(/\t/g, " ").replace(INVISIBLE_CHARACTERS, "");
  return VISIBLE_CHARACTER.test(cleaned) ? cleaned : "";
}

/** 1 行で出す文（名前・お題）。cleanText に加えて、改行を空白にする */
export function cleanLine(text: string): string {
  return cleanText(text).replace(/\n+/g, " ");
}

/** 仮: 名前の長さの上限 */
export const PLAYER_NAME_MAX_LENGTH = 10;

/** 参加者の名前。見えない文字と前後の空白は除き、空にはできない */
export const PlayerNameSchema = z
  .string()
  .overwrite(cleanLine)
  .trim()
  .min(1)
  .max(PLAYER_NAME_MAX_LENGTH);

export type PlayerName = z.infer<typeof PlayerNameSchema>;

/** コメントの長さの上限（CLAUDE.md の「フェーズの中身」） */
export const COMMENT_MAX_LENGTH = 30;

/** コメントの本文。見えない文字と前後の空白は除き、空にはできない */
export const CommentTextSchema = z
  .string()
  .overwrite(cleanText)
  .trim()
  .min(1)
  .max(COMMENT_MAX_LENGTH);

export type CommentText = z.infer<typeof CommentTextSchema>;

/** 撮った理由の長さの上限（CLAUDE.md の「フェーズの中身」） */
export const REASON_MAX_LENGTH = 30;

/** 撮った理由の本文。見えない文字と前後の空白は除き、空にはできない */
export const ReasonTextSchema = z
  .string()
  .overwrite(cleanText)
  .trim()
  .min(1)
  .max(REASON_MAX_LENGTH);

export type ReasonText = z.infer<typeof ReasonTextSchema>;

/** モード。名前は仮（CLAUDE.md の「ホスト・人数・名前・モード」） */
export const ModeSchema = z.enum(["casual", "icebreak", "ideahack"]);

export type Mode = z.infer<typeof ModeSchema>;

/**
 * ひっくり返しで、みんなのコメントに「！」をつけられるモードか。
 * カジュアルだけで、結果ではコメントを「！」の多い順に並べる（CLAUDE.md の「判断の基準」）
 */
export function hasExclamations(mode: Mode): boolean {
  return mode === "casual";
}

// ---- お題 ----

/**
 * お題の出し方（CLAUDE.md の「お題の出し方」）。
 * none: お題を出さない / random: 始めたときにサーバーがモードのお題の候補から選ぶ / host: ホストが書く
 */
export const PromptStyleSchema = z.enum(["none", "random", "host"]);

export type PromptStyle = z.infer<typeof PromptStyleSchema>;

/** モードごとの、はじめのお題の出し方。ホストがモードを切り替えたら、これに戻す */
export const DEFAULT_PROMPT_STYLE: Record<Mode, PromptStyle> = {
  casual: "none",
  icebreak: "random",
  ideahack: "host",
};

/** ホストが書くお題の長さの上限 */
export const PROMPT_MAX_LENGTH = 30;

/** ホストが書くお題。見えない文字と前後の空白は除く。書きかけで空のこともあるので、空も受け付ける（空では始められない） */
export const CustomPromptSchema = z
  .string()
  .overwrite(cleanLine)
  .trim()
  .max(PROMPT_MAX_LENGTH);

/**
 * モードごとの撮影のお題の候補（#57 で決めた文に、あとから足したもの）。「ランダム」のとき、サーバーがここから 1 つ選ぶ。
 * 何回か遊んでも同じお題が出にくいよう、多めに置く。カジュアルは遊んでいて面白いもの、アイスブレイクは誰でも答えやすいもの、
 * アイデアハックはいろいろな向きのアイデアが出るものにする。人をけなす言葉は使わない
 */
export const MODE_PROMPTS: Record<Mode, readonly string[]> = {
  casual: [
    "思わず二度見したもの",
    "最近いちばん気になった色",
    "ちょっと不思議な形",
    "誰かに見せたくなった景色",
    "身の回りの小さな発見",
    "名前をつけたくなるもの",
    "主人公っぽいもの",
    "タイトルをつけたくなる 1 枚",
    "ついツッコミたくなるもの",
    "音をつけたくなるもの",
    "いまの気分に近いもの",
    "実はすごいと思うもの",
  ],
  icebreak: [
    "最近のお気に入り",
    "毎日使っているもの",
    "自分らしいと思うもの",
    "最近ちょっとうれしかったこと",
    "好きな場所",
    "最近食べておいしかったもの",
    "最近買ってよかったもの",
    "いつも持ち歩いているもの",
    "好きな色のもの",
    "最近ハマっているもの",
    "休みの日によく行く場所",
    "元気が出るもの",
    "推してるもの",
    "みんなにおすすめしたいもの",
    "地元の写真",
    "好きな食べもの",
    "最近撮ったお気に入りの 1 枚",
    "最近行った場所",
    "大事にしているもの",
    "好きな季節を感じるもの",
    "つい集めてしまうもの",
  ],
  ideahack: [
    "もっと便利にできそうなもの",
    "使いにくいと感じるもの",
    "別の使い方ができそうなもの",
    "組み合わせると面白そうなもの",
    "困っている人がいそうな場面",
    "もっと楽しくできそうなもの",
    "もっと活かせそうなもの",
    "10 年後には変わっていそうなもの",
    "みんなで使うもの",
    "ありそうでなかったもの",
  ],
};

/**
 * 投稿（posting）が始まったときに、お題を大きく出す演出の時間（ミリ秒。#151）。画面はこの順に動かす。
 * サーバーは、演出を出すときに、投稿の締め切りをこの合計（PROMPT_INTRO_MS）だけ延ばす
 */
export const PROMPT_INTRO_TIMELINE = {
  /** 何もない画面 */
  blank: 500,
  /** イラストを、大きいところから縮めながら出す */
  illustrationIn: 400,
  /** イラストが出きってから、お題を出し始めるまで */
  beforePrompt: 1000,
  /** お題を出す */
  promptIn: 300,
  /** お題が出きってから、消し始めるまで */
  hold: 2500,
  /** イラストを消し、投稿画面を出す（同時に終わる） */
  fadeOut: 500,
} as const;

/** お題の演出の全体の時間（ミリ秒） */
export const PROMPT_INTRO_MS = Object.values(PROMPT_INTRO_TIMELINE).reduce(
  (sum, ms) => sum + ms,
  0,
);

/**
 * コメント（commenting）・共有（reveal）に進んだときの演出の時間（ミリ秒）。画面はこの順に動かす。
 * サーバーは、コメントの締め切りをこの合計（PHASE_INTRO_MS）だけ延ばす
 */
export const PHASE_INTRO_TIMELINE = {
  /** 1 枚目の絵を、少し下から出す */
  illustrationIn: 500,
  /** 吹き出しに、言葉を出す */
  textIn: 300,
  /** 言葉が出きってから、2 枚目の絵に切り替えるまで */
  beforeSwitch: 1000,
  /** 2 枚目の絵に切り替えてから、消し始めるまで */
  afterSwitch: 700,
  /** 絵と言葉を一緒に少し下に消し、次の画面を出す（同時に終わる） */
  fadeOut: 500,
} as const;

/** コメント・共有に進んだときの演出の全体の時間（ミリ秒） */
export const PHASE_INTRO_MS = Object.values(PHASE_INTRO_TIMELINE).reduce(
  (sum, ms) => sum + ms,
  0,
);

/** お題なし（「なし」）のときに、お題の代わりに出す言葉（お題の演出と投稿画面） */
export const NO_PROMPT_TEXT = "なんでも";

/**
 * 投稿が始まったときに、お題の演出を出すか（#151）。from は、どこから投稿に進んだか。
 * 待機（lobby）の「はじめる」では、いつも出す（お題なしでも、「なんでも」と出す）。
 * 結果（result）からの「もう一度」では、お題が変わったとき（ランダムで選び直したとき）だけ出す
 * （同じお題のまま始めたとき・お題なしのときは出さない）
 */
export function showsPromptIntro(
  from: "lobby" | "result",
  previous: string | null,
  next: string | null,
): boolean {
  if (from === "lobby") return true;
  return next !== null && next !== previous;
}

/** API がエラーのときのレスポンス */
export const ErrorResponseSchema = z.object({ error: z.string() });

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

// ---- 参加者 ----

/** 参加者 ID。サーバーが発行する。ほかの参加者にも見える */
export const PlayerIdSchema = z.string().min(1).max(64);

export type PlayerId = z.infer<typeof PlayerIdSchema>;

/** 本人だけが知るトークン。サーバーが発行する。ほかの参加者には送らない */
export const SessionTokenSchema = z.string().min(1).max(128);

export type SessionToken = z.infer<typeof SessionTokenSchema>;

/**
 * ブラウザごとの ID（32 桁の 16 進数の乱数）。画面が作ってブラウザに保存し、部屋を作る・参加するときに送る。
 * ホストが「このルームでの再参加を許可しない」でキックした人を、同じ部屋に入れないためと、利用状況の統計で同じ人を 2 回数えないために使う。
 * ほかの参加者には送らない
 */
export const ClientIdSchema = z.string().regex(/^[0-9a-f]{32}$/);

export type ClientId = z.infer<typeof ClientIdSchema>;

/**
 * 使っている端末の情報。利用状況の統計（apps/worker/CLAUDE.md の「利用状況の統計」）だけに使い、ほかの参加者には送らない。
 * 接続の attachment（2KB まで）に入れるので、短いものだけにする。画面で分からなかったものは入れない
 */
export const DeviceInfoSchema = z.object({
  os: z.enum([
    "iOS",
    "iPadOS",
    "Android",
    "Windows",
    "macOS",
    "ChromeOS",
    "Linux",
    "Other",
  ]),
  osVersion: z
    .string()
    .regex(/^\d{1,5}(\.\d{1,5}){0,3}$/)
    .optional(),
  /** 機種（例: Pixel 9、iPhone） */
  model: z
    .string()
    .regex(/^[\w .,()+-]{1,40}$/)
    .optional(),
  browser: z.enum([
    "Chrome",
    "Edge",
    "Firefox",
    "Safari",
    "Samsung Internet",
    "Discord",
    "Other",
  ]),
  /** ブラウザの、小数点より前のバージョン */
  browserVersion: z
    .string()
    .regex(/^\d{1,5}$/)
    .optional(),
  screenWidth: z.number().int().positive().max(20_000),
  screenHeight: z.number().int().positive().max(20_000),
  screenScale: z.number().positive().max(20),
  orientation: z.enum(["Portrait", "Landscape"]),
  colorScheme: z.enum(["Light", "Dark"]),
  /** 端末（ブラウザ）の言語（例: ja-JP）と、その言語・地域 */
  locale: z
    .string()
    .regex(/^[A-Za-z0-9-]{2,20}$/)
    .optional(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .optional(),
  region: z
    .string()
    .regex(/^([A-Z]{2}|\d{3})$/)
    .optional(),
  /** アプリのバージョンと、ビルド番号（コミット番号の先頭。開発サーバーでは dev） */
  appVersion: z.string().regex(/^[\w.-]{1,20}$/),
  buildNumber: z.string().regex(/^[\w.-]{1,20}$/),
});

export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

/** POST /api/rooms（部屋を作る）と POST /api/rooms/:roomId/players（参加する）のリクエスト */
export const JoinRequestSchema = z.object({
  name: PlayerNameSchema,
  /** 前のバージョンの画面は送ってこないので、なくても受け付ける */
  clientId: ClientIdSchema.optional(),
});

export type JoinRequest = z.infer<typeof JoinRequestSchema>;

/** POST /api/rooms と POST /api/rooms/:roomId/players のレスポンス。自分の参加者 ID とトークン */
export const JoinResponseSchema = z.object({
  roomId: AnyRoomIdSchema,
  playerId: PlayerIdSchema,
  token: SessionTokenSchema,
});

export type JoinResponse = z.infer<typeof JoinResponseSchema>;

// ---- Discord Activity ----

/** GET /api/discord/config のレスポンス。Discord のアプリの ID（公開してよい値） */
export const DiscordConfigResponseSchema = z.object({
  clientId: z.string().min(1),
});

export type DiscordConfigResponse = z.infer<typeof DiscordConfigResponseSchema>;

/**
 * POST /api/rooms/:roomId/card-link の答え。視点カードの画像を置いた、Discord の CDN の URL。
 * 画面は、これを Discord の外のブラウザで開く
 */
export const CardLinkResponseSchema = z.object({
  url: z.string().startsWith("https://cdn.discordapp.com/"),
});
export type CardLinkResponse = z.infer<typeof CardLinkResponseSchema>;

/** POST /api/discord/token のリクエスト。SDK の authorize でもらったコード */
export const DiscordTokenRequestSchema = z.object({
  code: z.string().min(1).max(512),
});

/** POST /api/discord/token のレスポンス。SDK の authenticate に使う。サーバーには保存しない */
export const DiscordTokenResponseSchema = z.object({
  accessToken: z.string().min(1),
});

export type DiscordTokenResponse = z.infer<typeof DiscordTokenResponseSchema>;

/**
 * POST /api/discord/rooms（アクティビティのインスタンスの部屋に入る）のリクエスト。
 * Discord のアクセストークンは Authorization ヘッダーで送る。レスポンスは JoinResponse
 */
export const DiscordJoinRequestSchema = z.object({
  // Discord の API の URL に入れるので、ID に使う文字だけにする（"." や "/" で、別の API を指させない）。
  // 例: i-1276580072400224306-gc-912952092627435520-912954213460484116
  instanceId: z
    .string()
    .max(256)
    .regex(/^[\w-]+$/),
});

/**
 * Bot に求める権限（チャンネルを見る・メッセージを送信・埋め込みリンク・ファイルを添付）。
 * VC のチャットに、写真付きの Embed を送るのに要る。Discord の権限のビットを足したもの
 */
export const DISCORD_BOT_PERMISSIONS =
  (1 << 10) | (1 << 11) | (1 << 14) | (1 << 15);

/**
 * アクティビティを開いたチャンネルで、Bot が持っている権限。VC のチャットに送るには全部要る。
 * null は、確かめられなかったもの（チャンネルが見えないと、Discord はほかの権限を教えない）
 */
export const DiscordBotPermissionsSchema = z.object({
  /** チャンネルを見る */
  viewChannel: z.boolean().nullable(),
  /** 接続。VC のチャットには、これがないと送れない（Bot を追加するときには求めていないので、足りないときだけ画面に出す） */
  connect: z.boolean().nullable(),
  /** メッセージを送信 */
  sendMessages: z.boolean().nullable(),
  /** 埋め込みリンク */
  embedLinks: z.boolean().nullable(),
  /** ファイルを添付 */
  attachFiles: z.boolean().nullable(),
});

export type DiscordBotPermissions = z.infer<typeof DiscordBotPermissionsSchema>;

/** Bot の権限が足りないと分かっているか。まだ確かめていない・確かめられなかった（null）だけなら false */
export function lacksBotPermission(
  permissions: DiscordBotPermissions | null,
): boolean {
  return (
    permissions !== null && Object.values(permissions).some((p) => p === false)
  );
}

/**
 * ふりかえりに進んだときに、写真とコメントを VC のチャットに送るか。
 * Bot がサーバーにいない・権限が足りないと分かっているときは、送っても失敗するので送らない
 */
export function postsToDiscordChannel(
  discord: NonNullable<RoomState["discord"]>,
): boolean {
  return (
    discord.canPost &&
    discord.postToChannel &&
    discord.botInGuild !== false &&
    !lacksBotPermission(discord.botPermissions)
  );
}

/**
 * Bot（このアプリ）をサーバーに追加する Discord の画面の URL。
 * サーバーを選ばせず、いまのサーバーに、上の権限で追加する
 */
export function discordBotInstallUrl(clientId: string, guildId: string) {
  // packages/shared はブラウザの型（URLSearchParams）を使わないので、自分でつなぐ
  const params: [string, string][] = [
    ["client_id", clientId],
    ["permissions", String(DISCORD_BOT_PERMISSIONS)],
    // 0: サーバーに追加する
    ["integration_type", "0"],
    ["scope", "bot applications.commands"],
    ["guild_id", guildId],
    ["disable_guild_select", "true"],
  ];
  const query = params
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `https://discord.com/oauth2/authorize?${query}`;
}

/** 部屋の状態に入れる参加者。トークンは入れない */
export const PlayerSchema = z.object({
  id: PlayerIdSchema,
  name: z.string(),
  isHost: z.boolean(),
  /** アバターのイラストの番号（0 から AVATAR_COUNT - 1）。Web 版では、同じ部屋の中で重ならない */
  avatar: z
    .number()
    .int()
    .min(0)
    .max(AVATAR_COUNT - 1),
  /**
   * Discord の部屋で、Discord のアイコンの URL（https://cdn.discordapp.com/...）。
   * あればイラストの代わりに出す。Web 版の部屋と、アイコンを設定していない人は null
   */
  avatarUrl: z.string().nullable(),
  /**
   * WebSocket がつながっているか。投稿・コメント・共有では、切れていても参加者は消さず「切断中」にする。
   * 待機とふりかえりでは、いつも true（切れたままの人は、少し待ってから退出したことにする）
   */
  connected: z.boolean(),
  /**
   * いまのフェーズで終わったか。posting は写真と撮った理由を投稿したこと、
   * commenting は最後の写真で「次へ」を押したこと、reveal と result は「準備OK」を押したこと。ほかのフェーズでは false
   */
  done: z.boolean(),
  /**
   * commenting で、まだ書き終えていない人が、いま何枚目の写真にコメントを書いているか
   * （number は 1 から、total はその人がコメントする写真の数）。ほかのときは null。
   * 番号だけを送り、どの写真かは送らない
   */
  commentingPhoto: z
    .object({
      number: z.number().int().positive(),
      total: z.number().int().positive(),
    })
    .nullable(),
});

export type Player = z.infer<typeof PlayerSchema>;

/**
 * ひっくり返し・結果のあいだに抜けた人（#149）。写真とコメントは残すので、撮った人・書いた人として出す名前とアバターだけを持つ
 */
export const LeftPlayerSchema = PlayerSchema.pick({
  id: true,
  name: true,
  avatar: true,
  avatarUrl: true,
});

export type LeftPlayer = z.infer<typeof LeftPlayerSchema>;

/** 観戦している人。トークンは入れない */
export const WatcherSchema = z.object({
  id: PlayerIdSchema,
  name: z.string(),
  /** Discord のアイコンの URL（PlayerSchema の avatarUrl と同じ）。なければ、眠っている鳥の絵を出す */
  avatarUrl: z.string().nullable(),
  /** 参加を希望しているか（空きができたときと、次のゲームが始まるときに、参加者になる） */
  waiting: z.boolean(),
});

export type Watcher = z.infer<typeof WatcherSchema>;

// ---- 写真とコメント ----

/**
 * 投稿（写真 1 枚と撮った理由）の ID。サーバーが乱数で発行する。投稿者が分かる情報は入れない。
 * 写真を選び直すたびに新しくする（同じ ID の写真は変わらないので、画面やブラウザが写真をキャッシュしてよい）
 */
export const PostIdSchema = z.string().min(1).max(64);

export type PostId = z.infer<typeof PostIdSchema>;

/** 写真の大きさの上限（バイト）。サーバーは、これを超える写真を受け付けない（apps/worker/CLAUDE.md の「写真」） */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;

/**
 * 仮: 写真の長い辺の上限（px）。画面はこの大きさまで縮めてから送り、サーバーはこれを超える写真を受け付けない。
 * ファイルは小さくても、縦横がとても大きい JPEG は、開いた人のブラウザのメモリを使い切ってしまうため
 */
export const PHOTO_MAX_LONG_SIDE = 1600;

/**
 * POST /api/rooms/:roomId/result-images（Discord の VC のチャットに送る画像）の multipart で、
 * 全部の写真の視点カードを 1 枚に並べた「まとめ画像」を入れる名前。ほかの画像の名前は投稿 ID（乱数）なので重ならない
 */
export const RESULT_SUMMARY_FIELD = "summary";

/**
 * まとめ画像の大きさの上限（バイト）。8 枚ぶんを並べても 3〜4MB ほどなので、余裕を持たせた値。
 * Discord に Bot が添付できる大きさ（10MB）より小さくする
 */
export const RESULT_SUMMARY_MAX_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/rooms/:roomId/dm-image（視点カードの画像を、送った人の Discord の DM に送る）の画像の大きさの上限（バイト）。
 * 送るのは、まとめ画像か、それより小さい 1 枚ぶんの画像
 */
export const DM_IMAGE_MAX_BYTES = RESULT_SUMMARY_MAX_BYTES;

/**
 * POST /api/rooms/:roomId/photos（写真をアップロードする）のレスポンス。
 * 本文は JPEG のバイト列そのもので送り、トークンは Authorization ヘッダーで送る
 */
export const UploadPhotoResponseSchema = z.object({
  /** アップロードした写真の投稿 ID。GET /api/rooms/:roomId/photos/:postId で写真を受け取れる */
  postId: PostIdSchema,
});

export type UploadPhotoResponse = z.infer<typeof UploadPhotoResponseSchema>;

/** コメントの ID。サーバーが乱数で発行する */
export const CommentIdSchema = z.string().min(1).max(64);

export type CommentId = z.infer<typeof CommentIdSchema>;

/** 写真の一部分へのコメントで、虫眼鏡の大きさ。画面では「小」「中」「大」 */
export const MagnifierSizeSchema = z.enum(["small", "medium", "large"]);

export type MagnifierSize = z.infer<typeof MagnifierSizeSchema>;

/** 虫眼鏡の大きさを選ばなかったときの大きさ */
export const DEFAULT_MAGNIFIER_SIZE: MagnifierSize = "medium";

/**
 * 写真の一部分へのコメントで、虫眼鏡を置いた場所（写真の左上を (0, 0)、右下を (1, 1) とした割合）と大きさ。
 * 写真全体へのコメントでは null
 */
export const CommentPointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  // 大きさを選べるようにする前の画面（開いたままのタブ）から届いたときは、中にする
  size: MagnifierSizeSchema.default(DEFAULT_MAGNIFIER_SIZE),
});

export type CommentPoint = z.infer<typeof CommentPointSchema>;

/** reveal で開かれたコメント */
export const RevealedCommentSchema = z.object({
  id: CommentIdSchema,
  /** 仮: コメントを書いた人。開かれたら、書いた人も見せる */
  authorId: PlayerIdSchema,
  text: z.string(),
  /** 写真の一部分へのコメントなら、虫眼鏡を置いた場所。写真全体へのコメントなら null */
  point: CommentPointSchema.nullable(),
  /** 自分が「！」をつけたか（カジュアルだけ。ほかのモードでは false） */
  exclaimed: z.boolean(),
  /**
   * ついた「！」の数（全員ぶん）。reveal でも、つけたり取り消したりするたびに全員に送る。
   * 「！」のないモードでは null。誰がつけたかは送らない
   */
  exclamations: z.number().int().nonnegative().nullable(),
});

export type RevealedComment = z.infer<typeof RevealedCommentSchema>;

/**
 * 部屋の状態に入れる写真。画像は GET /api/rooms/:roomId/photos/:postId で、トークンを付けて受け取る。
 * 投稿者・撮った理由・コメントは、明かされるまで本人以外には入れない（CLAUDE.md の「判断の基準」）
 */
export const PhotoSchema = z.object({
  id: PostIdSchema,
  /** 投稿者。reveal で撮った理由をひっくり返すまでは null（自分の写真なら自分の ID） */
  authorId: PlayerIdSchema.nullable(),
  /** 撮った理由。reveal でひっくり返すまでは null（自分の写真なら自分の理由） */
  reason: z.string().nullable(),
  /** 開かれたコメント。開かれるまでは入れない。開いた順で、result では「！」の多い順（同じ数なら開いた順） */
  comments: z.array(RevealedCommentSchema),
});

export type Photo = z.infer<typeof PhotoSchema>;

/**
 * reveal でいまどこまで開いたか。ホストがボタンを押すたびに進む。
 * コメントを全部開いたあとは awaitingReady になり、みんなが「準備OK」を押すと次の写真に進む
 */
export const RevealCursorSchema = z.object({
  /** いま開いている写真（photos の何番目か） */
  photoIndex: z.number().int().nonnegative(),
  /** いまの写真で開いたコメントの数 */
  openedComments: z.number().int().nonnegative(),
  /** いまの写真のコメントの数。ホストが「次のコメント」と「次へ」のどちらを出すかに使う */
  totalComments: z.number().int().nonnegative(),
  /** いまの写真の撮った理由（本人のコメント）をひっくり返したか。写真ごとに、みんなのコメントより先にひっくり返す */
  reasonRevealed: z.boolean(),
  /**
   * いまの写真のコメントを全部開いて、みんなの「準備OK」を待っているか。
   * このあいだは、写真の上に全員ぶんの虫眼鏡を出す。だれが押したかは players の done
   */
  awaitingReady: z.boolean(),
});

export type RevealCursor = z.infer<typeof RevealCursorSchema>;

// ---- リアクション ----

/** リアクションは 4 種類: ハート・きらきら・びっくり・はてな（CLAUDE.md の「判断の基準」） */
export const ReactionKindSchema = z.enum([
  "heart",
  "sparkle",
  "surprise",
  "question",
]);

export type ReactionKind = z.infer<typeof ReactionKindSchema>;

/** 仮: 1 人が 1 秒に送れるリアクションの数。超えた分は、画面でもサーバーでも捨てる */
export const REACTION_LIMIT_PER_SECOND = 10;

/** 仮: 画面に同時に浮かべるリアクションの数。超えた分は出さない */
export const REACTION_MAX_FLOATING = 30;

/** リアクションの回数を数える時間の幅 */
const REACTION_WINDOW_MS = 1000;

/**
 * 続けて送りすぎていないか決める。history は、その人がこれまでに送った時刻。
 * 受け付けるなら、古い時刻を捨てて now を足した履歴を返す。windowMs のあいだに limit 回を超えていたら null
 */
export function acceptWithin(
  history: readonly number[],
  now: number,
  limit: number,
  windowMs: number,
): number[] | null {
  const recent = history.filter((t) => now - t < windowMs);
  if (recent.length >= limit) return null;
  return [...recent, now];
}

/**
 * リアクションを受け付けるか決める（1 秒に REACTION_LIMIT_PER_SECOND 回まで）。
 * サーバーと画面の両方で使い、同じ回数で止める。history と返す値は acceptWithin と同じ
 */
export function acceptReaction(
  history: readonly number[],
  now: number,
): number[] | null {
  return acceptWithin(
    history,
    now,
    REACTION_LIMIT_PER_SECOND,
    REACTION_WINDOW_MS,
  );
}

// ---- 部屋の状態 ----

/**
 * サーバーが送る部屋の状態（スナップショット）。受け取る人ごとにサーバーが作る（apps/worker の roomStateFor）。
 * 撮った理由・コメント・投稿者など、本人以外に見せないものは、明かされるまで入れない
 */
export const RoomStateSchema = z.object({
  roomId: AnyRoomIdSchema,
  phase: PhaseSchema,
  /**
   * 自分が観戦しているか。待機画面で「観戦に移動」を押した人と、Discord の部屋で、
   * ゲームの途中に開いた人（と、部屋がいっぱいで入れなかった人）。
   * 観戦している人は players に入らず、ゲームでは reveal と result だけ見られる
   */
  watching: z.boolean(),
  /** 観戦している人。観戦を始めた順。lobby では全員、ほかのフェーズでは自分だけを入れる（ほかの人の画面には出さないため） */
  watchers: z.array(WatcherSchema),
  /** Discord の部屋の設定。Web 版の部屋では null */
  discord: z
    .object({
      /** VC のチャットに投稿できる場所か（サーバーのチャンネル。DM やグループ DM の通話ではできない） */
      canPost: z.boolean(),
      /** 本人のコメントをひっくり返したときに、写真とコメントを VC のチャットに送るか。ホストが待機画面で選ぶ */
      postToChannel: z.boolean(),
      /**
       * Bot（このアプリ）がサーバーに入っているか。入っていないと VC のチャットに送れない。
       * まだ確かめていないときと、Discord に確かめられなかったときは null
       */
      botInGuild: z.boolean().nullable(),
      /** Bot の、アクティビティを開いたチャンネルでの権限。サーバーに入っていないとき・確かめられていないときは null */
      botPermissions: DiscordBotPermissionsSchema.nullable(),
    })
    .nullable(),
  mode: ModeSchema,
  /** お題の出し方 */
  promptStyle: PromptStyleSchema,
  /**
   * ホストが書いたお題。lobby のホストにだけ入れる（ほかの人には posting の prompt で初めて見せる）。
   * ほかの人・ほかのフェーズでは null
   */
  customPrompt: z.string().nullable(),
  /** ゲームのあいだのお題。始めたときにサーバーが決める。lobby と、お題を出さないときは null */
  prompt: z.string().nullable(),
  /** 参加した順 */
  players: z.array(PlayerSchema),
  /**
   * ひっくり返し・結果のあいだに抜けた人（#149）。写真とコメントは残すので、撮った人・書いた人の名前とアバターを出すのに使う。
   * 参加者の一覧（players）には入れない。次のゲームが始まるときに消す（投稿・コメントのあいだに抜けた人は、写真もコメントも消すので入れない）
   */
  leftPlayers: z.array(LeftPlayerSchema),
  /**
   * 部屋の状態が進んだ回数。ホストの「次へ」（advance）に付けて送り、
   * 2 回押されたり、ほかの人と同時に押されたりしても、1 回だけ進むようにする
   */
  step: z.number().int().nonnegative(),
  /** いまのフェーズの制限時間が切れる時刻（UNIX 時間のミリ秒）。制限時間がなければ null */
  deadline: z.number().nullable(),
  /** 自分の投稿。まだ投稿していなければ null */
  myPost: z.object({ id: PostIdSchema, reason: z.string() }).nullable(),
  /**
   * 見せる写真。並び順は参加した順ではなく、サーバーがばらばらにした順。
   * commenting: 自分以外の写真（投稿者・撮った理由・コメントは入れない）
   * reveal: 全員の写真（開いたところまで、投稿者・撮った理由・コメントを入れる）
   * result: 全員の写真（全部入れる）
   * ほかのフェーズでは空
   */
  photos: z.array(PhotoSchema),
  /** commenting で、自分が書いたコメント（写真の ID ごと）。ほかの人のコメントは入れない */
  myComments: z.record(
    PostIdSchema,
    z.object({ text: z.string(), point: CommentPointSchema.nullable() }),
  ),
  /** reveal でいまどこまで開いたか。reveal のときだけ入れる */
  reveal: RevealCursorSchema.nullable(),
  /**
   * result で、ホストが「もう一度」を選び、みんなの「準備OK」を待っているか。だれが押したかは players の done。
   * 次のゲームのお題は、始まるまで誰にも送らない
   */
  awaitingNextGame: z.boolean(),
});

export type RoomState = z.infer<typeof RoomStateSchema>;

// ---- WebSocket のメッセージ ----

/** クライアント → サーバー */
export const ClientMessageSchema = z.discriminatedUnion("type", [
  // つないだら最初に送る。トークンで参加者を見分ける（再接続も同じ）
  z.object({
    type: z.literal("hello"),
    token: SessionTokenSchema,
    // 統計に使うだけなので、形が正しくなくても（前のバージョンの画面など）、なかったことにしてつなぐ
    device: DeviceInfoSchema.optional().catch(undefined),
  }),
  // lobby: 自分の名前を変える
  z.object({ type: z.literal("rename"), name: PlayerNameSchema }),
  // lobby: ホストがほかの参加者にホストを譲る
  z.object({ type: z.literal("transferHost"), playerId: PlayerIdSchema }),
  // ホストがほかの参加者（lobby では、観戦している人も）を部屋から外す。ゲームの途中でもできる。
  // ban が true なら、その人を、この部屋がなくなるまで入れないようにする
  z.object({
    type: z.literal("kick"),
    playerId: PlayerIdSchema,
    ban: z.boolean().default(false),
  }),
  // lobby: 参加している人が、観戦に移る。参加を希望している観戦者が送ると、希望を取り消す
  z.object({ type: z.literal("watch") }),
  // lobby: 観戦している人が、参加に移る。部屋がいっぱいなら、参加を希望していることにし、空きができたら参加者になる
  z.object({ type: z.literal("play") }),
  // lobby: ホストがモードを選ぶ
  z.object({ type: z.literal("setMode"), mode: ModeSchema }),
  // lobby: ホストがお題の出し方を選ぶ
  z.object({ type: z.literal("setPromptStyle"), style: PromptStyleSchema }),
  // lobby: ホストがお題を書く（書きかけで送ることもある）
  z.object({ type: z.literal("setCustomPrompt"), text: CustomPromptSchema }),
  // lobby: Discord の部屋で、ホストが VC のチャットに送るかを選ぶ
  z.object({ type: z.literal("setChannelPost"), enabled: z.boolean() }),
  // lobby: Discord の部屋で、Bot がサーバーに入ったかを確かめ直してもらう（追加の画面から戻ったときなど）。
  // 観戦している人も送れる。画面が自動で送るので、サーバーはエラーを返さない。短い間に何度も確かめない
  z.object({ type: z.literal("checkDiscordBot") }),
  // lobby: ホストが「はじめる」を押す（posting に進む）
  z.object({ type: z.literal("start") }),
  // posting: 撮った理由を送って投稿を終える。写真は先に HTTP（POST /api/rooms/:roomId/photos）でアップロードしておく
  z.object({ type: z.literal("post"), reason: ReasonTextSchema }),
  // commenting: 写真にコメントを書く（同じ写真にもう一度送ると書き直す）。書かずに「次へ」を押した写真には送らない。
  // point は、写真の一部分へのコメントなら虫眼鏡を置いた場所、写真全体へのコメントなら null
  z.object({
    type: z.literal("comment"),
    postId: PostIdSchema,
    text: CommentTextSchema,
    point: CommentPointSchema.nullable(),
  }),
  // commenting: 前に書いたコメントを消す（書き直して空にしたとき。コメントなしにする）
  z.object({ type: z.literal("deleteComment"), postId: PostIdSchema }),
  // commenting: いまコメントを書いている写真を知らせる。ほかの人に「1 / 3 枚目」と出すため。
  // 写真を出したとき・つなぎ直したときに、画面が自動で送る
  z.object({ type: z.literal("viewPhoto"), postId: PostIdSchema }),
  // commenting: 最後の写真で「次へ」を押した（書き直しのときは、書き直し終えた）
  z.object({ type: z.literal("finishCommenting") }),
  // commenting: 書き終えたあとで、書き直すために戻る（書き終えていないことに戻す）。
  // commenting のあいだ（制限時間が来るまで。アイデアハックではホストが進めるまで）できる
  z.object({ type: z.literal("resumeCommenting") }),
  // posting: 投稿し終えたあとで、写真とコメントを選び直すために戻る（投稿し直すまで、終えていないことにする）
  z.object({ type: z.literal("resumePosting") }),
  // ホストの「次へ」。reveal では 1 つずつ開き（撮った理由をひっくり返す → コメントを開く → 次のコメント → 全員ぶんの虫眼鏡を出す）、
  // アイデアハックの posting と commenting では、終わっていない人がいても次に進める。
  // reveal と result で「準備OK」を待っているあいだは、そろっていなくても次に進める（画面では、2 秒の長押しで送る）。
  // step は、押したときに画面に出ていた部屋の状態の step
  z.object({
    type: z.literal("advance"),
    step: z.number().int().nonnegative(),
  }),
  // 「準備OK」。つながっている参加者が全員押したら次に進む。
  // reveal では、コメントを全部開いたあとに押し、次の写真（最後の写真なら result）に進む。
  // result では、ホストが「もう一度」を選んだあとに押し、次のゲーム（posting）に進む。
  // step は、押したときに画面に出ていた部屋の状態の step
  z.object({
    type: z.literal("ready"),
    step: z.number().int().nonnegative(),
  }),
  // 「準備OK」の取り消し。押したあと、まだ次に進んでいなければ、押していないことに戻す（誤タップのため）。
  // step は ready と同じ。いまの step と違えば（もう次に進んだ）、何もしない
  z.object({
    type: z.literal("unready"),
    step: z.number().int().nonnegative(),
  }),
  // reveal: リアクションを送る
  z.object({ type: z.literal("reaction"), kind: ReactionKindSchema }),
  // reveal: カジュアルで、全部のコメントを開き終えた写真の、ほかの人のコメントに「！」をつける（on が true）か、取り消す（false）。
  // 1 件に 1 人 1 つ
  z.object({
    type: z.literal("exclaim"),
    commentId: CommentIdSchema,
    on: z.boolean(),
  }),
  // returnToLobby は、ゲームの途中（posting・commenting・reveal）でも、ホストの「中断」として送れる（同じく写真とコメントを消して lobby に戻る）。
  // result: ホストが「ルームに戻る」（lobby に戻る）か「もう一度」（同じ参加者・モードで posting から）を選ぶ。
  // どちらでも、前のゲームの写真・撮った理由・コメントは消す。
  // 「もう一度」は、すぐには始めず、みんなの「準備OK」を待つ（ホストは押したことにする）。待つあいだも「ルームに戻る」は選べる
  z.object({ type: z.literal("returnToLobby") }),
  // 「もう一度」は、同じモード・お題の出し方で続ける（ホストが決めるなら同じお題、ランダムなら選び直す）。
  // モードやお題を変えるときは「ルームに戻る」
  z.object({ type: z.literal("playAgain") }),
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/** サーバー → クライアント */
export const ServerMessageSchema = z.discriminatedUnion("type", [
  // 部屋の状態。つないだときと、変わったとき（フェーズが進んだときも）に送る
  z.object({ type: z.literal("state"), state: RoomStateSchema }),
  // ほかの人が押したリアクション。誰が押したかは入れない
  z.object({ type: z.literal("reaction"), kind: ReactionKindSchema }),
  // 送ったメッセージを受け付けなかったとき
  z.object({ type: z.literal("error"), error: z.string() }),
  // 部屋の状態だけでは分からない出来事のお知らせ。部屋の状態より先に送る。
  // posterLeft: アイデアハックで、写真を投稿した人が抜けたので、ゲームを中断して待機に戻した
  z.object({ type: z.literal("notice"), notice: z.enum(["posterLeft"]) }),
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;

/** サーバーが WebSocket を閉じるときの理由（4000〜4999 はアプリが自由に使える） */
export const CloseCode = {
  /** トークンが正しくない（部屋から退出した・部屋がなくなった など）。つなぎ直しても戻れない */
  InvalidSession: 4001,
  /** 同じ参加者が別の接続でつないだので、古いほうを閉じた */
  Replaced: 4002,
  /** ホストに部屋から外された。つなぎ直しても戻れない */
  Kicked: 4003,
  /**
   * ゲームの途中（投稿・コメント・ひっくり返し）で、ほかの人がみんな退出して 1 人だけになったので、部屋を閉じた。
   * 画面は「ゲームがおわりました」のポップアップを出してから、トップ画面に戻る
   */
  GameOver: 4004,
} as const;
