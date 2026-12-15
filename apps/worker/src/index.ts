import {
  AnyRoomIdSchema,
  type CardLinkResponse,
  type DiscordConfigResponse,
  DiscordJoinRequestSchema,
  DiscordTokenRequestSchema,
  type DiscordTokenResponse,
  DM_IMAGE_MAX_BYTES,
  type ErrorResponse,
  JoinRequestSchema,
  type JoinResponse,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_LONG_SIDE,
  PhaseSchema,
  PostIdSchema,
  ROOM_CAPACITY,
  type RoomId,
  RoomIdSchema,
  type RoomResponse,
  type SessionToken,
  SessionTokenSchema,
  type UploadPhotoResponse,
} from "@repo/shared";
import { type Context, Hono } from "hono";
import {
  avatarUrlOf,
  buildDmImageMessage,
  buildResultMessage,
  buildSummaryMessage,
  DiscordApiError,
  type DmRefusal,
  discordConfig,
  dmRefusalOf,
  exchangeCode,
  fetchActivityInstance,
  fetchCurrentMember,
  fetchCurrentUser,
  openDmChannel,
  playerNameOf,
  postChannelMessage,
  SUMMARY_FILENAME,
  uploadActivityAttachment,
} from "./discord";
import {
  fitsPhotoSize,
  jpegSize,
  RESULT_IMAGES_MAX_BYTES,
  readBodyUpTo,
  readResultImages,
} from "./photo";
import { clientKey } from "./rateLimit";
import type { JoinFailure, UploadCheck } from "./room";
import { JSON_BODY_MAX_BYTES } from "./roomConfig";

export { Room } from "./room";
export { RoomRegistry } from "./roomRegistry";

type AppContext = Context<{ Bindings: Env }>;

const app = new Hono<{ Bindings: Env }>();

/** 使用中のルーム ID の台帳（アプリ全体で 1 つ） */
const registry = (env: Env) => env.ROOM_REGISTRY.getByName("global");

/** 部屋の Durable Object */
const roomObject = (env: Env, objectId: string) =>
  env.ROOMS.get(env.ROOMS.idFromString(objectId));

const error = (message: string): ErrorResponse => ({ error: message });

const INVALID_ROOM_ID = "ルーム ID は 0 から始まらない 6 桁の数字です";
const ROOM_NOT_FOUND = "この部屋は見つかりません";
const INVALID_NAME = "名前を入れてください";
const NOT_A_PLAYER = "この部屋の参加者ではありません";
const PHOTO_TOO_LARGE = `写真が大きすぎます（${PHOTO_MAX_BYTES / 1024 / 1024}MB まで）`;
const PHOTO_TOO_LONG = `写真が大きすぎます（長い辺が ${PHOTO_MAX_LONG_SIDE}px まで）`;
const PHOTO_NOT_FOUND = "この写真は見つかりません";
const UPLOAD_CLOSED = "いまは写真を出せません";
const TOO_MANY_REQUESTS =
  "アクセスが集中しています。少し待ってから、もう一度試してください";

const JOIN_FAILURE_MESSAGES: Record<JoinFailure, string> = {
  full: `この部屋はいっぱいです（${ROOM_CAPACITY} 人まで）`,
  started: "この部屋はもう始まっています",
  banned: "ホストが再参加を許可していないため、この部屋には入れません",
};

/** 送りすぎのときのレスポンス。回数は 1 分ごとに数えるので、1 分待てば受け付ける */
const tooManyRequests = (c: AppContext) =>
  c.json(error(TOO_MANY_REQUESTS), 429, { "Retry-After": "60" });

/** 同じ IP アドレスからのリクエストが、limiter の上限（wrangler.jsonc の ratelimits）を超えていないか */
async function withinLimit(c: AppContext, limiter: RateLimit) {
  const key = clientKey(c.req.header("CF-Connecting-IP"));
  return (await limiter.limit({ key })).success;
}

/**
 * URL の部屋の ID を確かめ、部屋の Durable Object の ID を探す。だめならエラーのレスポンスを返す。
 * Discord の部屋の ID も受け付ける（参加者が写真や WebSocket を使うため）。
 * Web 版の参加（POST /api/rooms/:roomId/players）だけは、6 桁のルーム ID しか受け付けない
 */
async function findRoom(
  c: AppContext,
): Promise<{ roomId: RoomId; objectId: string } | Response> {
  const roomId = AnyRoomIdSchema.safeParse(c.req.param("roomId"));
  if (!roomId.success) return c.json(error(INVALID_ROOM_ID), 400);
  // 6 桁の数字は、当てずっぽうで全部試せてしまうので、部屋があるか調べる前に回数を数える。
  // Discord の部屋の ID は推測できないので数えない（Discord のプロキシを通ると、全員が同じ IP アドレスに見えうる）
  if (
    RoomIdSchema.safeParse(roomId.data).success &&
    !(await withinLimit(c, c.env.ROOM_LOOKUP_LIMITER))
  ) {
    return tooManyRequests(c);
  }
  const objectId = await registry(c.env).find(roomId.data);
  if (!objectId) return c.json(error(ROOM_NOT_FOUND), 404);
  return { roomId: roomId.data, objectId };
}

/** Authorization ヘッダーのトークンを読む（トークンは URL には入れない）。形が正しくなければ null */
function readToken(c: AppContext): SessionToken | null {
  const result = SessionTokenSchema.safeParse(
    c.req.header("Authorization")?.replace(/^Bearer /, ""),
  );
  return result.success ? result.data : null;
}

/** リクエストの本文を読む。maxBytes を超えていれば null。Content-Length で超えると分かれば、読まずに断る */
async function readBody(c: AppContext, maxBytes: number) {
  if (Number(c.req.header("Content-Length")) > maxBytes) return null;
  return readBodyUpTo(c.req.raw.body, maxBytes);
}

/**
 * リクエストの本文を JSON として読む。JSON でないか、大きすぎれば null。中身は、使う側で Zod で確かめる。
 * Content-Type が application/json のものだけを受け付ける。ほかのサイトのページからこの形で送ろうとすると、
 * ブラウザが先にサーバーに確かめ（CORS のプリフライト）、許していないので送らない
 */
async function readJsonBody(c: AppContext): Promise<unknown> {
  const type = c.req.header("Content-Type")?.split(";")[0]?.trim();
  if (type?.toLowerCase() !== "application/json") return null;
  const body = await readBody(c, JSON_BODY_MAX_BYTES);
  if (!body) return null;
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

/** リクエストの本文から名前を読む。正しくなければ null */
async function readJoinRequest(c: AppContext) {
  const result = JoinRequestSchema.safeParse(await readJsonBody(c));
  return result.success ? result.data : null;
}

/** 写真や結果の画像の本文を読む前の確認（checkUpload・checkResultPost）で、断るときのレスポンス */
function uploadRejected(
  c: AppContext,
  check: Exclude<UploadCheck, "ok">,
  closedMessage: string,
) {
  switch (check) {
    case "invalid":
      return c.json(error(NOT_A_PLAYER), 401);
    case "closed":
      return c.json(error(closedMessage), 409);
    case "tooMany":
      return tooManyRequests(c);
  }
}

// API の答え全部に付けるヘッダー。画面のファイル（/api 以外）のヘッダーは apps/web/public/_headers にある
app.use("/api/*", async (c, next) => {
  await next();
  // WebSocket につながった答え（101）は、作り直すとつながりが切れるので触らない
  if (c.res.status === 101) return;
  // 先頭だけ JPEG に見せかけたファイルなどを、ブラウザがほかの形式（HTML など）として読まないようにする
  c.header("X-Content-Type-Options", "nosniff");
  // トークンなどが入るので、ブラウザや途中のサーバーに残さない（写真だけは、別の Cache-Control を付けている）
  if (!c.res.headers.has("Cache-Control")) {
    c.header("Cache-Control", "no-store");
  }
});

// 動作確認用のエンドポイント。
app.get("/api/health", (c) => {
  return c.json({ status: "ok", phases: PhaseSchema.options });
});

// 部屋を作る。サーバーが 6 桁のルーム ID を発行し、作った人をホストとして参加させる
app.post("/api/rooms", async (c) => {
  // 大量に作られて、ルーム ID を使い切られないようにする
  if (!(await withinLimit(c, c.env.ROOM_CREATE_LIMITER))) {
    return tooManyRequests(c);
  }
  const body = await readJoinRequest(c);
  if (!body) return c.json(error(INVALID_NAME), 400);
  const { roomId, objectId } = await registry(c.env).create();
  const result = await roomObject(c.env, objectId).addPlayer(
    roomId,
    body.name,
    true,
    body.clientId ?? null,
  );
  if (!result.ok) {
    return c.json(error("部屋を作れませんでした"), 500);
  }
  return c.json(result.value satisfies JoinResponse, 201);
});

// 部屋があるか確かめる
app.get("/api/rooms/:roomId", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  return c.json({ roomId: room.roomId } satisfies RoomResponse);
});

// 部屋に参加する。参加者 ID と、本人だけが知るトークンを返す。
// 6 桁のルーム ID だけを受け付け、Discord の部屋には入れない（Discord の部屋の ID は推測できず、画面にも出さない）
app.post("/api/rooms/:roomId/players", async (c) => {
  if (!RoomIdSchema.safeParse(c.req.param("roomId")).success) {
    return c.json(error(INVALID_ROOM_ID), 400);
  }
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const body = await readJoinRequest(c);
  if (!body) return c.json(error(INVALID_NAME), 400);
  const result = await roomObject(c.env, room.objectId).addPlayer(
    room.roomId,
    body.name,
    false,
    body.clientId ?? null,
  );
  if (!result.ok) {
    return c.json(error(JOIN_FAILURE_MESSAGES[result.reason]), 409);
  }
  return c.json(result.value satisfies JoinResponse, 201);
});

// トークンの参加者が、まだ部屋にいるか確かめる（開き直したときに、「再接続しますか？」と聞くかを決めるため）。いなければ 401
app.get("/api/rooms/:roomId/players/me", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token || !(await roomObject(c.env, room.objectId).hasPlayer(token))) {
    return c.json(error(NOT_A_PLAYER), 401);
  }
  return c.body(null, 204);
});

// 「退出」。待機中だけでなく、ゲームの途中でもできる（#149）。トークンは Authorization ヘッダーで送る（URL には入れない）
app.delete("/api/rooms/:roomId/players/me", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  const result = await roomObject(c.env, room.objectId).removePlayer(token);
  switch (result) {
    case "ok":
      return c.body(null, 204);
    case "invalid":
      return c.json(error(NOT_A_PLAYER), 401);
  }
});

// 写真をアップロードする（posting のあいだだけ）。本文は JPEG のバイト列そのもの（multipart にしない）。
// トークンは Authorization ヘッダーで送る。1 人 1 枚なので、選び直したら前の写真と置き換わる。
// 写真を受け取るときに使う投稿 ID を返す
app.post("/api/rooms/:roomId/photos", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  // 送ってよい人か・送りすぎていないかを、大きな本文を読む前に確かめる
  const check = await roomObject(c.env, room.objectId).checkUpload(token);
  if (check !== "ok") return uploadRejected(c, check, UPLOAD_CLOSED);
  const photo = await readBody(c, PHOTO_MAX_BYTES);
  if (!photo) return c.json(error(PHOTO_TOO_LARGE), 413);
  // 形式と縦横の大きさは、Content-Type ではなく、ファイルの中身で確かめる
  const size = jpegSize(photo);
  if (!size) return c.json(error("JPEG の画像を送ってください"), 415);
  if (!fitsPhotoSize(size)) return c.json(error(PHOTO_TOO_LONG), 413);
  const result = await roomObject(c.env, room.objectId).uploadPhoto(
    token,
    photo,
  );
  if (!result.ok) return uploadRejected(c, result.reason, UPLOAD_CLOSED);
  return c.json({ postId: result.postId } satisfies UploadPhotoResponse, 201);
});

// 写真を返す。同じ部屋の参加者だけが見られる。自分の写真はいつでも、ほかの人の写真は commenting から。
// トークンは Authorization ヘッダーで送る（画面は fetch で受け取り、object URL にして出す）
app.get("/api/rooms/:roomId/photos/:postId", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  const postId = PostIdSchema.safeParse(c.req.param("postId"));
  if (!postId.success) return c.json(error(PHOTO_NOT_FOUND), 404);
  const result = await roomObject(c.env, room.objectId).findPhoto(
    token,
    postId.data,
  );
  if (!result.ok) {
    return result.reason === "invalid"
      ? c.json(error(NOT_A_PLAYER), 401)
      : c.json(error(PHOTO_NOT_FOUND), 404);
  }
  const object = await c.env.PHOTOS.get(result.key);
  if (!object) return c.json(error(PHOTO_NOT_FOUND), 404);
  return new Response(object.body, {
    headers: {
      "Content-Type": "image/jpeg",
      // 投稿 ID は写真を選び直すたびに変わるので、同じ URL の写真は変わらない。そのためブラウザにキャッシュさせる。
      // private: 共有のキャッシュ（CDN など）には置かせない。
      // Vary: 同じブラウザの別のタブ（別の参加者）には、キャッシュから返さず、サーバーで確かめる
      "Cache-Control": "private, max-age=86400, immutable",
      Vary: "Authorization",
    },
  });
});

// ---- Discord Activity（apps/worker/CLAUDE.md の「Discord Activity」） ----

const DISCORD_NOT_CONFIGURED = "Discord で遊ぶための設定がまだです";
const DISCORD_UNAVAILABLE =
  "Discord につながりませんでした。もう一度試してください";
const RESULT_POST_CLOSED = "いまは VC のチャットに送れません";
const DM_CLOSED = "いまは DM に送れません";
const CARD_LINK_CLOSED = "いまは画像を開けません";
const DM_REFUSAL_MESSAGES: Record<DmRefusal, string> = {
  noGuild:
    "DM を送信する権限がありません。「ミカタ！」のアプリをサーバーに追加すると送れます",
  refused:
    "DM を送信する権限がありません。Discord のサーバーの「プライバシー設定」で、ダイレクトメッセージを許可しているか確かめてください",
};

// Discord の部屋で結果（result）に進んだときに、ホストの画面が作った画像（写真に虫眼鏡を重ねたもの）を受け取り、
// コメントなどの文と一緒に、1 つのメッセージにまとめて VC のチャットに送る。
// 送り終わったら、全部の写真の視点カードを 1 枚に並べた「まとめ画像」を、次のメッセージで送る。
// 本文は multipart で、名前を投稿 ID にした JPEG を写真の数だけと、まとめ画像（RESULT_SUMMARY_FIELD）を入れる。トークンは Authorization ヘッダーで送る。
// 送ってよいか（ホストか・結果か・オンか・まだ送っていないか・写真がそろっているか）は部屋の Durable Object で確かめ、
// 文の中身もそこで作る（画面から届いた文は使わない）
app.post("/api/rooms/:roomId/result-images", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  // 送ってよい人か・送りすぎていないかを、大きな本文を読む前に確かめる
  const check = await roomObject(c.env, room.objectId).checkResultPost(token);
  if (check !== "ok") return uploadRejected(c, check, RESULT_POST_CLOSED);
  const body = await readBody(c, RESULT_IMAGES_MAX_BYTES);
  if (!body) return c.json(error(PHOTO_TOO_LARGE), 413);
  const form = await new Response(body, {
    headers: { "Content-Type": c.req.header("Content-Type") ?? "" },
  })
    .formData()
    .catch(() => null);
  const images = form ? await readResultImages(form) : null;
  if (!images) return c.json(error("JPEG の画像を送ってください"), 400);
  const result = await roomObject(c.env, room.objectId).claimResultPost(token, [
    ...images.photos.keys(),
  ]);
  if (!result.ok) {
    return result.reason === "mismatch"
      ? c.json(error("写真の数が合いません"), 400)
      : uploadRejected(c, result.reason, RESULT_POST_CLOSED);
  }
  const message = buildResultMessage(result.photos, result.prompt);
  try {
    await postChannelMessage(
      config,
      result.channelId,
      message.payload,
      result.photos.map((photo, i) => ({
        bytes: images.photos.get(photo.postId) ?? new ArrayBuffer(0),
        filename: message.filenames[i] ?? "",
      })),
    );
    // まとめ画像は、写真ごとの Embed が届いてから送る（チャットで、Embed の下に並ぶように）
    if (images.summary) {
      const summary = buildSummaryMessage();
      await postChannelMessage(config, result.channelId, summary.payload, [
        { bytes: images.summary, filename: summary.filename },
      ]);
    }
  } catch (e) {
    // 送れなくても（Bot がサーバーにいない・権限がない など）、ゲームは止めずにログだけ残す
    console.error("VC のチャットに送れませんでした", e);
    return c.json(error(DISCORD_UNAVAILABLE), 502);
  }
  return c.body(null, 204);
});

// ふりかえりの視点カードの画像（本文は JPEG のバイト列そのもの）を、頼んだ本人の Discord の DM に送る。
// Discord の中では画像を端末に保存できないため。画像は画面が作る。送る相手は、トークンの参加者（観戦している人も）の
// Discord のユーザー ID で、画面からは選べない。画像は保存しない
app.post("/api/rooms/:roomId/dm-image", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  // 送ってよい人か・送りすぎていないかを、大きな本文を読む前に確かめる
  const check = await roomObject(c.env, room.objectId).checkDmImage(token);
  if (!check.ok) return uploadRejected(c, check.reason, DM_CLOSED);
  const image = await readBody(c, DM_IMAGE_MAX_BYTES);
  if (!image) return c.json(error("画像が大きすぎて、DM に送れません"), 413);
  if (!jpegSize(image)) {
    return c.json(error("JPEG の画像を送ってください"), 400);
  }
  const message = buildDmImageMessage();
  try {
    const channelId = await openDmChannel(config, check.discordUserId);
    await postChannelMessage(config, channelId, message.payload, [
      { bytes: image, filename: message.filename },
    ]);
  } catch (e) {
    const refusal =
      e instanceof DiscordApiError
        ? dmRefusalOf(e.code, check.botInGuild)
        : null;
    if (refusal) return c.json(error(DM_REFUSAL_MESSAGES[refusal]), 403);
    console.error("DM に送れませんでした", e);
    return c.json(error(DISCORD_UNAVAILABLE), 502);
  }
  return c.body(null, 204);
});

// ふりかえりの視点カードの画像（本文は JPEG のバイト列そのもの）を、Discord の CDN に置き、その URL を返す。
// 画面は、その URL を Discord の外のブラウザで開き、そこで保存してもらう（スマホでも保存できるように）。
// DM（dm-image）と違い、Bot がサーバーにいなくても使える。アップロードは、頼んだ本人の Discord のアクセストークン
// （X-Discord-Token。部屋に入るときと同じもの）で行い、保存しない。画像も保存しない
app.post("/api/rooms/:roomId/card-link", async (c) => {
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  const token = readToken(c);
  if (!token) return c.json(error(NOT_A_PLAYER), 401);
  const accessToken = c.req.header("X-Discord-Token")?.trim();
  if (!accessToken) return c.json(error(NOT_A_PLAYER), 401);
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  // 送ってよい人か・送りすぎていないかを、大きな本文を読む前に確かめる（DM と同じ条件・同じ回数の制限）
  const check = await roomObject(c.env, room.objectId).checkDmImage(token);
  if (!check.ok) return uploadRejected(c, check.reason, CARD_LINK_CLOSED);
  const image = await readBody(c, DM_IMAGE_MAX_BYTES);
  if (!image) return c.json(error("画像が大きすぎます"), 413);
  if (!jpegSize(image)) {
    return c.json(error("JPEG の画像を送ってください"), 400);
  }
  try {
    const url = await uploadActivityAttachment(config, accessToken, {
      bytes: image,
      filename: SUMMARY_FILENAME,
    });
    return c.json({ url } satisfies CardLinkResponse);
  } catch (e) {
    console.error("視点カードの画像を Discord に置けませんでした", e);
    return c.json(error(DISCORD_UNAVAILABLE), 502);
  }
});

// Discord のアプリの ID を返す（画面は、これで SDK を始める）。秘密の値ではない
app.get("/api/discord/config", (c) => {
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  return c.json({ clientId: config.clientId } satisfies DiscordConfigResponse);
});

// SDK の authorize でもらったコードを、アクセストークンに換える。
// アクセストークンは画面の authenticate と、次の POST /api/discord/rooms に使う。サーバーには保存しない
app.post("/api/discord/token", async (c) => {
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  if (!(await withinLimit(c, c.env.DISCORD_AUTH_LIMITER))) {
    return tooManyRequests(c);
  }
  const body = DiscordTokenRequestSchema.safeParse(await readJsonBody(c));
  if (!body.success) return c.json(error("認可のコードがありません"), 400);
  try {
    const accessToken = await exchangeCode(config, body.data.code);
    return c.json({ accessToken } satisfies DiscordTokenResponse);
  } catch (e) {
    console.error(e);
    return c.json(error("Discord の認可ができませんでした"), 401);
  }
});

// アクティビティのインスタンスの部屋に入る。部屋がなければ作り、最初の人をホストにする。
// Discord のクライアントから来るデータはそのまま信じず、アクセストークンで本人を、
// Bot のトークンで本人がそのインスタンスにいるかを、Discord に確かめてから入れる
app.post("/api/discord/rooms", async (c) => {
  const config = discordConfig(c.env);
  if (!config) return c.json(error(DISCORD_NOT_CONFIGURED), 503);
  if (!(await withinLimit(c, c.env.DISCORD_AUTH_LIMITER))) {
    return tooManyRequests(c);
  }
  const accessToken = c.req.header("Authorization")?.replace(/^Bearer /, "");
  if (!accessToken) return c.json(error("Discord の認可がありません"), 401);
  const body = DiscordJoinRequestSchema.safeParse(await readJsonBody(c));
  if (!body.success) return c.json(error("インスタンスがありません"), 400);
  try {
    const user = await fetchCurrentUser(config, accessToken);
    const instance = await fetchActivityInstance(config, body.data.instanceId);
    if (!instance?.users.includes(user.id)) {
      return c.json(error("このアクティビティに参加していません"), 403);
    }
    const guildId = instance.location.guild_id ?? null;
    const member = guildId
      ? await fetchCurrentMember(accessToken, guildId)
      : null;
    const { roomId, objectId } = await registry(c.env).findOrCreateDiscord(
      body.data.instanceId,
    );
    const joined = await roomObject(c.env, objectId).joinDiscord(roomId, {
      discordUserId: user.id,
      instanceId: body.data.instanceId,
      name: playerNameOf(user, member),
      avatarUrl: avatarUrlOf(user, member, guildId),
      channelId: instance.location.channel_id,
      guildId,
      // VC のチャットに送れるのは、サーバーのチャンネル（gc）だけ。DM・グループ DM の通話（pc）では送れない
      canPost: instance.location.kind === "gc" && guildId !== null,
    });
    if (!joined.ok) {
      return c.json(error(JOIN_FAILURE_MESSAGES[joined.reason]), 409);
    }
    return c.json(joined.value satisfies JoinResponse, 201);
  } catch (e) {
    console.error(e);
    if (e instanceof DiscordApiError && e.status === 401) {
      return c.json(error("Discord の認可が切れました"), 401);
    }
    return c.json(error(DISCORD_UNAVAILABLE), 502);
  }
});

// 部屋の WebSocket につなぐ。つないだら最初に hello でトークンを送る
app.get("/api/rooms/:roomId/ws", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return c.json(error("WebSocket で接続してください"), 426);
  }
  const room = await findRoom(c);
  if (room instanceof Response) return room;
  return roomObject(c.env, room.objectId).fetch(c.req.raw);
});

export default app;
