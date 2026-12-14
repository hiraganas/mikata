// 利用状況の統計（TelemetryDeck）。決まりごとは apps/worker/CLAUDE.md の「利用状況の統計」にある。
// 送るのは、ゲームが始まったときと、ふりかえりに進んだときだけ。部屋の Durable Object（room.ts）から使う
import type { DeviceInfo, Mode } from "@repo/shared";

/** TelemetryDeck の Organization の名前と、アプリの ID。どちらも公開してよい値 */
const NAMESPACE = "com.hiraganas";
const APP_ID = "2453BF60-8624-45AF-A6C7-1E1F697F8B77";
const INGEST_URL = `https://nom.telemetrydeck.com/v3/${NAMESPACE}/`;

/** 返事をこれ以上は待たない */
const SEND_TIMEOUT_MS = 5_000;

/**
 * 人を見分ける ID を、元に戻せない文字列に変えるための鍵。値は wrangler secret（本番だけ）に置く。
 * なければ null で、統計は送らない（手元の開発サーバーの分が、本番の数に混ざらないように）
 */
export function telemetryHashKey(env: object): string | null {
  const value = (env as Record<string, unknown>).TELEMETRY_HASH_KEY;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** ゲームに参加している人 */
export type TelemetryPlayer = {
  id: string;
  isHost: boolean;
  discordUserId: string | null;
  clientId: string | null;
  /** 使っている端末。つながっていない人と、前のバージョンの画面の人は null */
  device: DeviceInfo | null;
};

export type TelemetryGame = {
  edition: "web" | "discord";
  mode: Mode;
  players: TelemetryPlayer[];
};

/** Game.started・Game.finished は 1 回のゲームに 1 件、Game.played は参加した人ごとに 1 件 */
type EventType = "Game.started" | "Game.played" | "Game.finished";

/**
 * その人をいつも同じ文字列にするキー。Discord のユーザー ID か、Web 版のブラウザごとの ID。
 * どちらもなければ（前のバージョンの画面など）、参加者 ID にする（その部屋だけの人として数える）
 */
function userKey(player: TelemetryPlayer): string {
  if (player.discordUserId) return `discord:${player.discordUserId}`;
  if (player.clientId) return `web:${player.clientId}`;
  return `player:${player.id}`;
}

/**
 * 鍵つきのハッシュ（HMAC-SHA256）にする。Discord のユーザー ID は数字なので、
 * ただのハッシュだと、全部の数字を試して元の ID を探せてしまう
 */
async function hashUser(key: string, player: TelemetryPlayer): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    encoder.encode(userKey(player)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** 端末の情報を、TelemetryDeck に用意されている項目の名前にする。分からないものは入れない */
export function deviceParameters(
  device: DeviceInfo | null,
): Record<string, string | number> {
  if (!device) return {};
  const [major, minor] = device.osVersion?.split(".") ?? [];
  const parameters: Record<string, string | number | undefined> = {
    "TelemetryDeck.Device.platform": device.os,
    "TelemetryDeck.Device.operatingSystem": device.os,
    "TelemetryDeck.Device.systemVersion":
      device.osVersion && `${device.os} ${device.osVersion}`,
    "TelemetryDeck.Device.systemMajorVersion": major && `${device.os} ${major}`,
    "TelemetryDeck.Device.systemMajorMinorVersion":
      major && `${device.os} ${major}.${minor ?? "0"}`,
    "TelemetryDeck.Device.modelName": device.model,
    "TelemetryDeck.Device.orientation": device.orientation,
    "TelemetryDeck.Device.screenResolutionWidth": device.screenWidth,
    "TelemetryDeck.Device.screenResolutionHeight": device.screenHeight,
    "TelemetryDeck.Device.screenScaleFactor": device.screenScale,
    "TelemetryDeck.AppInfo.version": device.appVersion,
    "TelemetryDeck.AppInfo.buildNumber": device.buildNumber,
    "TelemetryDeck.AppInfo.versionAndBuildNumber": `${device.appVersion} ${device.buildNumber}`,
    "TelemetryDeck.RunContext.locale": device.locale?.replaceAll("-", "_"),
    "TelemetryDeck.UserPreference.language": device.language,
    "TelemetryDeck.UserPreference.region": device.region,
    "TelemetryDeck.UserPreference.colorScheme": device.colorScheme,
    browser: device.browser,
    browserVersion: device.browserVersion,
  };
  return Object.fromEntries(
    Object.entries(parameters).filter(
      (entry): entry is [string, string | number] => entry[1] !== undefined,
    ),
  );
}

/**
 * 送るイベントを作る。1 回のゲームに 1 件のものは、ホストの分として送る
 * （部屋などを 1 人の利用者として送ると、TelemetryDeck の利用者の数が、実際より多くなるため）
 */
export async function buildEvents(
  kind: "started" | "finished",
  game: TelemetryGame,
  hashKey: string,
  now: Date,
): Promise<Record<string, string | number>[]> {
  const host = game.players.find((p) => p.isHost) ?? game.players[0];
  if (!host) return [];
  const event = async (type: EventType, player: TelemetryPlayer) => ({
    appID: APP_ID,
    clientUser: await hashUser(hashKey, player),
    receivedAt: now.toISOString(),
    type,
    isTestMode: "false",
    "Game.edition": game.edition,
    "Game.mode": game.mode,
    "Game.playerCount": String(game.players.length),
    ...deviceParameters(player.device),
  });
  if (kind === "finished") return [await event("Game.finished", host)];
  return Promise.all([
    event("Game.started", host),
    ...game.players.map((p) => event("Game.played", p)),
  ]);
}

/** 送る。ゲームは止めないので、失敗してもログに出すだけで、送り直さない */
export async function sendTelemetry(
  kind: "started" | "finished",
  game: TelemetryGame,
  hashKey: string,
) {
  try {
    const events = await buildEvents(kind, game, hashKey, new Date());
    if (events.length === 0) return;
    const res = await fetch(INGEST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(events),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    // 本文は使わないので、読まずに捨てる
    await res.body?.cancel();
    if (!res.ok) console.warn(`統計を送れませんでした（HTTP ${res.status}）`);
  } catch (e) {
    console.warn("統計を送れませんでした", e);
  }
}
