import {
  cleanLine,
  type DiscordBotPermissions,
  PLAYER_NAME_MAX_LENGTH,
} from "@repo/shared";
import { z } from "zod";

// Discord Activity で使う、Discord の API の呼び出しと、入力と出力だけで確かめられる関数。
// 決まりごとは apps/worker/CLAUDE.md の「Discord Activity」にある

const DISCORD_API = "https://discord.com/api/v10";
const DISCORD_CDN = "https://cdn.discordapp.com";

/**
 * Bot として Discord の API を呼ぶときの User-Agent。
 * Discord は Bot のリクエストに「DiscordBot (URL, 版)」の形を求めている
 */
const BOT_USER_AGENT = "DiscordBot (https://mikata.hiraganas.workers.dev, 1)";

/** Discord のアプリの設定。値は wrangler secret（本番）と .dev.vars（手元）に置き、リポジトリには書かない */
export type DiscordConfig = {
  clientId: string;
  clientSecret: string;
  botToken: string;
};

/**
 * 環境変数から Discord の設定を読む。どれか 1 つでもなければ null（Discord Activity は使えない）。
 * 秘密の値は wrangler types の型に出ないことがある（.dev.vars がない CI など）ので、ここで確かめて読む
 */
export function discordConfig(env: object): DiscordConfig | null {
  const values = env as Record<string, unknown>;
  const read = (key: string) => {
    const v = values[key];
    return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
  };
  const clientId = read("DISCORD_CLIENT_ID");
  const clientSecret = read("DISCORD_CLIENT_SECRET");
  const botToken = read("DISCORD_BOT_TOKEN");
  if (!clientId || !clientSecret || !botToken) return null;
  return { clientId, clientSecret, botToken };
}

// ---- Discord の API ----

/** Discord の API が思った答えを返さなかった */
export class DiscordApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Discord のエラーの番号（JSON の code）。読めなければ null */
    readonly code: number | null = null,
  ) {
    super(message);
  }
}

const TokenResponseSchema = z.object({ access_token: z.string().min(1) });

/** Discord の ID（snowflake）。数字の文字列 */
const SnowflakeSchema = z.string().regex(/^\d{1,25}$/);

const UserSchema = z.object({
  id: SnowflakeSchema,
  username: z.string(),
  global_name: z.string().nullish(),
  avatar: z.string().nullish(),
});

export type DiscordUser = z.infer<typeof UserSchema>;

/** GET /oauth2/@me の答え。user は、スコープ identify があるときだけ入る */
const AuthorizationSchema = z.object({
  application: z.object({ id: SnowflakeSchema }),
  user: UserSchema,
});

const GuildMemberSchema = z.object({
  nick: z.string().nullish(),
  avatar: z.string().nullish(),
});

export type DiscordGuildMember = z.infer<typeof GuildMemberSchema>;

const ActivityInstanceSchema = z.object({
  users: z.array(z.string()),
  location: z.object({
    /** gc: サーバーのチャンネル、pc: DM やグループ DM */
    kind: z.string(),
    channel_id: SnowflakeSchema,
    guild_id: SnowflakeSchema.nullish(),
  }),
});

export type DiscordActivityInstance = z.infer<typeof ActivityInstanceSchema>;

async function readJson<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  const result = schema.safeParse(await res.json().catch(() => null));
  if (!result.success) {
    throw new DiscordApiError("Discord の API の答えが読めませんでした", 502);
  }
  return result.data;
}

/** SDK の authorize でもらったコードを、アクセストークンに換える */
export async function exchangeCode(
  config: DiscordConfig,
  code: string,
): Promise<string> {
  const res = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "authorization_code",
      code,
    }),
  });
  if (!res.ok) {
    throw new DiscordApiError("認可のコードを換えられませんでした", res.status);
  }
  return (await readJson(res, TokenResponseSchema)).access_token;
}

/**
 * Discord が返した認可の情報（GET /oauth2/@me）から、本人を読む。このアプリ（clientId）に出した認可でなければ null。
 * ほかのアプリも、自分が受け取ったアクセストークンで同じ人の情報を読めるので、トークンが有効なだけでは本人だと決めない
 * （ほかのアプリの運営者が、そこで受け取ったトークンをここに送って、その人になりすませないように）
 */
export function authorizedUserOf(
  authorization: unknown,
  clientId: string,
): DiscordUser | null {
  const result = AuthorizationSchema.safeParse(authorization);
  if (!result.success || result.data.application.id !== clientId) return null;
  return result.data.user;
}

/** アクセストークンの持ち主（本人）。このアプリに出したトークンでなければ、401 の DiscordApiError を投げる */
export async function fetchCurrentUser(
  config: DiscordConfig,
  accessToken: string,
): Promise<DiscordUser> {
  const res = await fetch(`${DISCORD_API}/oauth2/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new DiscordApiError(
      "Discord のユーザーを確かめられませんでした",
      res.status,
    );
  }
  const user = authorizedUserOf(
    await res.json().catch(() => null),
    config.clientId,
  );
  if (!user) {
    throw new DiscordApiError("このアプリに出した認可ではありません", 401);
  }
  return user;
}

/** 本人の、そのサーバーでのニックネームとアイコン（スコープ guilds.members.read）。取れなければ null */
export async function fetchCurrentMember(
  accessToken: string,
  guildId: string,
): Promise<DiscordGuildMember | null> {
  const res = await fetch(`${DISCORD_API}/users/@me/guilds/${guildId}/member`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const result = GuildMemberSchema.safeParse(
    await res.json().catch(() => null),
  );
  return result.success ? result.data : null;
}

/**
 * アクティビティのインスタンス（同じ VC でアクティビティを開いている人たち）。Bot のトークンで呼ぶ。
 * インスタンスがなければ null
 */
export async function fetchActivityInstance(
  config: DiscordConfig,
  instanceId: string,
): Promise<DiscordActivityInstance | null> {
  const res = await fetch(
    `${DISCORD_API}/applications/${config.clientId}/activity-instances/${encodeURIComponent(instanceId)}`,
    {
      headers: {
        Authorization: `Bot ${config.botToken}`,
        "User-Agent": BOT_USER_AGENT,
      },
    },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new DiscordApiError(
      "インスタンスを確かめられませんでした",
      res.status,
    );
  }
  return readJson(res, ActivityInstanceSchema);
}

/**
 * Bot のトークンでサーバーを読んだときの HTTP のステータスから、Bot がサーバーに入っているかを決める。
 * 入っていなければ Discord は 403（Missing Access）か 404（Unknown Guild）を返す。
 * それ以外の失敗（Discord の不調など）は、分からないので null
 */
export function botInGuildOf(status: number): boolean | null {
  if (status >= 200 && status < 300) return true;
  if (status === 403 || status === 404) return false;
  return null;
}

/** Bot（このアプリ）がサーバーに入っているか。確かめられなければ null */
export async function fetchBotInGuild(
  config: DiscordConfig,
  guildId: string,
): Promise<boolean | null> {
  try {
    const res = await fetch(`${DISCORD_API}/guilds/${guildId}`, {
      headers: {
        Authorization: `Bot ${config.botToken}`,
        "User-Agent": BOT_USER_AGENT,
      },
    });
    return botInGuildOf(res.status);
  } catch {
    return null;
  }
}

/** Discord の権限のビット */
const PERMISSION = {
  administrator: 1n << 3n,
  viewChannel: 1n << 10n,
  sendMessages: 1n << 11n,
  embedLinks: 1n << 14n,
  attachFiles: 1n << 15n,
  connect: 1n << 20n,
} as const;

/**
 * Discord が返した、Bot のチャンネルでの権限（GET /channels/:id/permissions/member/:id の答え）を読む。読めなければ null。
 * この答えは、チャンネルが見えて、VC なら接続もできるときだけ返る。接続のビットは、VC でないチャンネルでは意味がないので見ない
 */
export function botPermissionsOf(body: unknown): DiscordBotPermissions | null {
  const result = z
    .object({ permissions: z.string().regex(/^\d{1,40}$/) })
    .safeParse(body);
  if (!result.success) return null;
  const bits = BigInt(result.data.permissions);
  const has = (bit: bigint) => (bits & (bit | PERMISSION.administrator)) !== 0n;
  return {
    viewChannel: has(PERMISSION.viewChannel),
    connect: true,
    sendMessages: has(PERMISSION.sendMessages),
    embedLinks: has(PERMISSION.embedLinks),
    attachFiles: has(PERMISSION.attachFiles),
  };
}

/**
 * 権限を読もうとして 403 が返ったときの、Bot の権限。チャンネルが見えないか、VC に接続できない。
 * どちらなのかは、チャンネルを読んだときの HTTP のステータス（channelStatus）で見分ける。分からなければ null
 */
export function deniedBotPermissionsOf(
  channelStatus: number,
): DiscordBotPermissions | null {
  const unknown = { sendMessages: null, embedLinks: null, attachFiles: null };
  if (channelStatus >= 200 && channelStatus < 300) {
    return { viewChannel: true, connect: false, ...unknown };
  }
  if (channelStatus === 403) {
    return { viewChannel: false, connect: null, ...unknown };
  }
  return null;
}

/**
 * Bot（このアプリ）が、チャンネルで持っている権限。ロールとチャンネルごとの設定を合わせた結果を Discord に聞く。
 * Bot のユーザー ID は、アプリの ID（Client ID）と同じ。確かめられなければ null
 */
export async function fetchBotPermissions(
  config: DiscordConfig,
  channelId: string,
): Promise<DiscordBotPermissions | null> {
  const headers = {
    Authorization: `Bot ${config.botToken}`,
    "User-Agent": BOT_USER_AGENT,
  };
  const channel = `${DISCORD_API}/channels/${channelId}`;
  try {
    const res = await fetch(
      `${channel}/permissions/member/${config.clientId}`,
      { headers },
    );
    if (res.ok) return botPermissionsOf(await res.json());
    if (res.status !== 403) return null;
    return deniedBotPermissionsOf((await fetch(channel, { headers })).status);
  } catch {
    return null;
  }
}

/**
 * Bot としてチャンネルにメッセージを送る（写真を添付する）。
 * 写真は、payload の attachments と同じ順に並べる（files[0], files[1] … が attachments の id 0, 1 … になる）。
 * VC のチャットには、VC のチャンネル ID に送る。Bot がそのサーバーに入っていて、
 * 「チャンネルを見る」「メッセージを送信」「埋め込みリンク」「ファイルを添付」を持っている必要がある
 */
export async function postChannelMessage(
  config: DiscordConfig,
  channelId: string,
  payload: DiscordMessagePayload,
  photos: readonly { bytes: ArrayBuffer | Uint8Array; filename: string }[],
): Promise<void> {
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  photos.forEach((photo, i) => {
    form.append(
      `files[${i}]`,
      new Blob([photo.bytes], { type: "image/jpeg" }),
      photo.filename,
    );
  });
  const res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${config.botToken}`,
      "User-Agent": BOT_USER_AGENT,
    },
    body: form,
  });
  if (!res.ok) throw await botApiError(res, "チャンネルに送れませんでした");
}

/** アクティビティ用のアップロード（uploadActivityAttachment）の答え。一時的な CDN の URL が入っている */
const ActivityAttachmentSchema = z.object({
  attachment: z.object({
    url: z.string().startsWith(`${DISCORD_CDN}/`),
  }),
});

/**
 * 画像を、アクティビティ用の API（POST /applications/:id/attachment）で Discord の CDN に置き、URL を返す。
 * 本人のアクセストークンで呼ぶ（Bot のトークンではない）ので、Bot がサーバーにいなくても使え、
 * アップロードしたのも本人になる。返る URL は一時的なもの（Discord が決める。期限はドキュメントに書かれていない）
 */
export async function uploadActivityAttachment(
  config: DiscordConfig,
  accessToken: string,
  image: { bytes: ArrayBuffer | Uint8Array; filename: string },
): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([image.bytes], { type: "image/jpeg" }),
    image.filename,
  );
  const res = await fetch(
    `${DISCORD_API}/applications/${config.clientId}/attachment`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );
  if (!res.ok)
    throw await botApiError(res, "画像をアップロードできませんでした");
  return (await readJson(res, ActivityAttachmentSchema)).attachment.url;
}

const ErrorBodySchema = z.object({ code: z.number() });

/** Bot として呼んだ API の、失敗した答えをエラーにする */
async function botApiError(
  res: Response,
  message: string,
): Promise<DiscordApiError> {
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // JSON でなければ、番号は分からない
  }
  return new DiscordApiError(
    `${message}: ${text}`,
    res.status,
    ErrorBodySchema.safeParse(body).data?.code ?? null,
  );
}

/** Bot とユーザーの DM のチャンネルを開き、ID を返す（もうあれば、同じものが返る） */
export async function openDmChannel(
  config: DiscordConfig,
  userId: string,
): Promise<string> {
  const res = await fetch(`${DISCORD_API}/users/@me/channels`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${config.botToken}`,
      "User-Agent": BOT_USER_AGENT,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ recipient_id: userId }),
  });
  if (!res.ok) throw await botApiError(res, "DM を開けませんでした");
  return (await readJson(res, z.object({ id: SnowflakeSchema }))).id;
}

/**
 * DM を送れなかったのが権限のためなら、その理由。ほかの失敗（Discord の不調など）は null。
 * - noGuild: 同じサーバーに Bot がいない（Bot は、同じサーバーにいる人にしか DM を送れない）
 * - refused: その人が、サーバーのメンバーからの DM を受け取らない設定にしているか、Bot をブロックしている
 */
export type DmRefusal = "noGuild" | "refused";

/** 50278: 同じサーバーにいない。50007: この人には送れない（同じサーバーにいないときにも返ることがある） */
export function dmRefusalOf(
  code: number | null,
  botInGuild: boolean | null,
): DmRefusal | null {
  if (code === 50278) return "noGuild";
  if (code === 50007) return botInGuild === false ? "noGuild" : "refused";
  return null;
}

// ---- 名前とアイコン ----

/**
 * 参加者の名前にする文字列。サーバーニックネーム → 表示名 → ユーザー名の順に、あるものを使う。
 * 見えない文字は除き（cleanLine。画面から届く名前と同じ）、見える文字がないものは使わない。
 * 名前の上限（PLAYER_NAME_MAX_LENGTH）を超える分は切る。絵文字などを途中で切らないよう、文字ごとに数える
 */
export function playerNameOf(
  user: Pick<DiscordUser, "username" | "global_name">,
  member: DiscordGuildMember | null,
): string {
  const full =
    [member?.nick, user.global_name, user.username]
      .map((n) => cleanLine(n ?? "").trim())
      .find((n) => n !== "") ?? "";
  let name = "";
  for (const char of full) {
    // PlayerNameSchema は UTF-16 の長さで数えるので、それを超えないところまで足す
    if (name.length + char.length > PLAYER_NAME_MAX_LENGTH) break;
    name += char;
  }
  return name.trim() || "ゲスト";
}

/** アイコンの画像のハッシュ（動くアイコンは a_ で始まる） */
const AVATAR_HASH = /^(a_)?[0-9a-f]{32}$/;

/** 画面で出すアイコンの大きさ（px）。画面では 20〜36px で出す */
const AVATAR_SIZE = 64;

/**
 * 参加者のアイコンの URL。サーバープロフィールのアイコン → Discord のアイコンの順に、あるものを使う。
 * どちらもなければ null（画面ではイラストのアバターを出す）。動くアイコンも、止まった PNG で出す
 */
export function avatarUrlOf(
  user: Pick<DiscordUser, "id" | "avatar">,
  member: DiscordGuildMember | null,
  guildId: string | null,
): string | null {
  if (!SnowflakeSchema.safeParse(user.id).success) return null;
  if (
    guildId &&
    SnowflakeSchema.safeParse(guildId).success &&
    member?.avatar &&
    AVATAR_HASH.test(member.avatar)
  ) {
    return `${DISCORD_CDN}/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.png?size=${AVATAR_SIZE}`;
  }
  if (user.avatar && AVATAR_HASH.test(user.avatar)) {
    return `${DISCORD_CDN}/avatars/${user.id}/${user.avatar}.png?size=${AVATAR_SIZE}`;
  }
  return null;
}

// ---- VC のチャットに送るメッセージ ----

/** Discord に送るメッセージの本文（multipart の payload_json） */
export type DiscordMessagePayload = {
  embeds: {
    color: number;
    author: { name: string; icon_url?: string };
    fields: { name: string; value: string }[];
    image: { url: string };
    footer: { text: string };
  }[];
  attachments: { id: number; filename: string }[];
  /** 名前やコメントに @ が入っていても、誰にも通知しない */
  allowed_mentions: { parse: never[] };
  /** メッセージのフラグ（SUPPRESS_NOTIFICATIONS など） */
  flags?: number;
};

/** 通知を出さずに送る（Discord のサイレントメッセージ）フラグ */
const SUPPRESS_NOTIFICATIONS = 1 << 12;

/** Embed の左の線の色（アプリの主な色のオレンジ） */
const EMBED_COLOR = 0xf98f1f;

/** 写真の添付ファイルの名前（1 枚目は photo-1.jpg）。Embed の画像は attachment:// でこれを指す */
const photoFilename = (index: number) => `photo-${index + 1}.jpg`;

/**
 * Discord の書式（太字・引用・リンクなど）として読まれる文字の前に \ を付け、書いたとおりに出す。
 * Embed のフィールドの名前と値は書式が効くので、参加者が書いた文（名前も）はこれを通す
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\*_~`|>#[\]()<:@-]/g, "\\$&");
}

/** VC のチャットに送る写真 1 枚ぶん */
export type ResultPostPhoto = {
  /** 撮った人 */
  author: { name: string; avatarUrl: string | null };
  /** 本人のコメント */
  reason: string;
  /** みんなのコメント（結果画面と同じ順） */
  comments: { authorName: string; text: string; pointed: boolean }[];
};

/**
 * 結果（result）に進んだときに、VC のチャットに送るメッセージ。
 * 写真ごとに、写真・撮った人・本人のコメント・みんなのコメント（書いた人の名前付き）・お題を 1 つの Embed にし、
 * ひっくり返した順に並べて、1 つのメッセージにまとめる（チャットの通知が 1 回で済むように）。
 * 写真は photo-1.jpg, photo-2.jpg … として添付し、それぞれの Embed の画像にする。
 * Discord の 1 部屋は最大 8 人（DISCORD_ROOM_CAPACITY）なので、Embed は 8 個まで（Discord の上限は、1 つのメッセージに 10 個）
 */
export function buildResultMessage(
  photos: readonly ResultPostPhoto[],
  /** ゲームのお題。出さないときは null */
  prompt: string | null,
): {
  payload: DiscordMessagePayload;
  /** 写真の添付ファイルの名前。photos と同じ順 */
  filenames: string[];
} {
  const filenames = photos.map((_, i) => photoFilename(i));
  const embeds = photos.map((photo, i) => ({
    color: EMBED_COLOR,
    author: {
      name: `${photo.author.name}さんの写真`,
      ...(photo.author.avatarUrl ? { icon_url: photo.author.avatarUrl } : {}),
    },
    fields: [
      { name: "本人のコメント", value: escapeMarkdown(photo.reason) },
      ...(photo.comments.length === 0
        ? [{ name: "みんなのコメント", value: "コメントはありませんでした" }]
        : photo.comments.map((c) => ({
            name: `${escapeMarkdown(c.authorName)}${c.pointed ? "（写真の一部分）" : ""}`,
            value: escapeMarkdown(c.text),
          }))),
    ],
    image: { url: `attachment://${filenames[i]}` },
    footer: {
      text: prompt ? `ミカタ！ ・ お題: ${prompt}` : "ミカタ！",
    },
  }));
  return {
    filenames,
    payload: {
      embeds,
      attachments: filenames.map((filename, id) => ({ id, filename })),
      allowed_mentions: { parse: [] },
    },
  };
}

/** まとめ画像・DM に送る画像の添付ファイルの名前。端末に保存したときの名前にもなる */
export const SUMMARY_FILENAME = "mikata.jpg";

/** 視点カードの画像を、本人の DM に送るメッセージ。画像だけを添付する */
export function buildDmImageMessage(): {
  payload: DiscordMessagePayload;
  filename: string;
} {
  return {
    filename: SUMMARY_FILENAME,
    payload: {
      embeds: [],
      attachments: [{ id: 0, filename: SUMMARY_FILENAME }],
      allowed_mentions: { parse: [] },
    },
  };
}

/**
 * 結果のメッセージ（buildResultMessage）のあとに送る、まとめ画像だけのメッセージ。
 * Discord の中では画像を端末に保存できないので、チャットから保存できるようにする。
 * Embed には入れず、そのまま添付する（大きく出て、保存もしやすい）。すぐ前のメッセージで通知が届いているので、通知は出さない
 */
export function buildSummaryMessage(): {
  payload: DiscordMessagePayload;
  filename: string;
} {
  return {
    filename: SUMMARY_FILENAME,
    payload: {
      embeds: [],
      attachments: [{ id: 0, filename: SUMMARY_FILENAME }],
      allowed_mentions: { parse: [] },
      flags: SUPPRESS_NOTIFICATIONS,
    },
  };
}
