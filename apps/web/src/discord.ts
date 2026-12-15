import type { DiscordSDK } from "@discord/embedded-app-sdk";
import {
  CardLinkResponseSchema,
  DISCORD_ROOM_CAPACITY,
  DiscordConfigResponseSchema,
  DiscordTokenResponseSchema,
  discordBotInstallUrl,
  ErrorResponseSchema,
  JoinResponseSchema,
  type RoomState,
} from "@repo/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";
import type { Room } from "./room";

// Discord Activity（Discord の VC の中で開いたとき）だけで使うもの。
// SDK（@discord/embedded-app-sdk）は Discord の中で開いたときだけ読み込み、Web 版を重くしない。
// 決まりごとはルートの CLAUDE.md の「Discord Activity」にある

/**
 * Discord のアクティビティの中で開いたか。
 * Discord はアクティビティの URL に frame_id と instance_id を付けて開く（SDK もこれを読む）
 */
export const IN_DISCORD = (() => {
  const params = new URLSearchParams(window.location.search);
  return params.has("frame_id") && params.has("instance_id");
})();

/** 認可で求めるスコープ。名前とアイコン（identify・guilds.members.read）と、Rich Presence（rpc.activities.write） */
const SCOPES = [
  "identify",
  "guilds.members.read",
  "rpc.activities.write",
] as const;

/** SDK の準備と認可が済んだ Discord とのつながり */
export type DiscordSession = {
  sdk: DiscordSDK;
  /** このアプリの Client ID（Bot をサーバーに追加する URL に使う） */
  clientId: string;
  /** Discord のアクセストークン。部屋に入るときにサーバーに送る（サーバーは保存しない） */
  accessToken: string;
};

const NETWORK_ERROR =
  "サーバーにつながりませんでした。もう一度試してください。";

async function request(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new ApiError(NETWORK_ERROR);
  }
}

/** サーバーが返したエラーのメッセージ。読めなければ fallback */
async function errorMessage(res: Response, fallback: string): Promise<string> {
  const result = ErrorResponseSchema.safeParse(
    await res.json().catch(() => null),
  );
  return result.success ? `${result.data.error}。` : fallback;
}

/**
 * SDK を準備し、認可を済ませる。はじめて開いた人には、Discord が許可を求める画面を出す。
 * 通信は、Developer Portal の URL マッピング（/ → Worker）で、Discord のプロキシを通って Worker に届く
 */
export async function startDiscord(): Promise<DiscordSession> {
  const configRes = await request("/api/discord/config");
  if (!configRes.ok) {
    throw new ApiError(await errorMessage(configRes, NETWORK_ERROR));
  }
  const { clientId } = DiscordConfigResponseSchema.parse(
    await configRes.json(),
  );
  const { DiscordSDK, Common, Platform } = await import(
    "@discord/embedded-app-sdk"
  );
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  // スマホでは縦向きに固定する（画面は縦向きを基本に作っている）。PC では使えないので呼ばない
  if (sdk.platform === Platform.MOBILE) {
    await sdk.commands
      .setOrientationLockState({
        lock_state: Common.OrientationLockStateTypeObject.PORTRAIT,
      })
      .catch(() => {});
  }
  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: "code",
    state: "",
    prompt: "none",
    scope: [...SCOPES],
  });
  const tokenRes = await request("/api/discord/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!tokenRes.ok) {
    throw new ApiError(
      await errorMessage(tokenRes, "Discord の認可ができませんでした。"),
    );
  }
  const { accessToken } = DiscordTokenResponseSchema.parse(
    await tokenRes.json(),
  );
  await sdk.commands.authenticate({ access_token: accessToken });
  return { sdk, clientId, accessToken };
}

/**
 * アクティビティのインスタンス（同じ VC でアクティビティを開いた人たち）の部屋に入る。
 * 部屋がなければサーバーが作り、最初の人をホストにする。ゲームの途中なら、観戦する人として入る
 */
export async function joinDiscordRoom(session: DiscordSession): Promise<Room> {
  const res = await request("/api/discord/rooms", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ instanceId: session.sdk.instanceId }),
  });
  if (!res.ok) {
    throw new ApiError(
      await errorMessage(
        res,
        "部屋に入れませんでした。もう一度試してください。",
      ),
    );
  }
  return JoinResponseSchema.parse(await res.json());
}

/** SDK の準備と認可は、ページを開いているあいだに 1 回だけ行う（React の StrictMode で 2 回呼ばれても） */
let sessionPromise: Promise<DiscordSession> | null = null;

function discordSession(): Promise<DiscordSession> {
  sessionPromise ??= startDiscord().catch((e: unknown) => {
    // 失敗したら、次に「もう一度入る」を押したときに、はじめからやり直す
    sessionPromise = null;
    throw e;
  });
  return sessionPromise;
}

/** 部屋に入れていないあいだの様子（Discord では、トップ画面の代わりに出す） */
export type DiscordGateState =
  /** 利用規約とプライバシーポリシーへの同意を待っている（同意のポップアップを出している。#171） */
  | { status: "consent" }
  | { status: "connecting" }
  | { status: "failed"; message: string };

/**
 * Discord の中で開いたら、SDK を準備して認可し、インスタンスの部屋に入る（トップ画面と名前の入力は出さない）。
 * consented が false のあいだ（利用規約とプライバシーポリシーに同意する前）は、Discord とつながずに待つ。
 * 同意する前に、Discord の認可の画面を出したり、Discord の情報を受け取ったりしないため。
 * enter で入り直す（キックされたあとの「もう一度入る」など）。fail で、入れなかった理由を出す
 */
export function useDiscordEntry(
  onEnter: (room: Room) => void,
  consented: boolean,
) {
  const [session, setSession] = useState<DiscordSession | null>(null);
  const [gate, setGate] = useState<DiscordGateState>(
    consented ? { status: "connecting" } : { status: "consent" },
  );
  const onEnterRef = useRef(onEnter);
  useEffect(() => {
    onEnterRef.current = onEnter;
  });

  const enter = useCallback(async () => {
    setGate({ status: "connecting" });
    try {
      const s = await discordSession();
      setSession(s);
      onEnterRef.current(await joinDiscordRoom(s));
    } catch (e) {
      setGate({
        status: "failed",
        message:
          e instanceof ApiError
            ? e.message
            : "Discord とつながりませんでした。もう一度試してください。",
      });
    }
  }, []);

  // 開いたら（同意する前なら、同意したら）すぐ入る。StrictMode で 2 回入っても、同じ Discord のユーザーなので同じ参加者に戻るだけ
  useEffect(() => {
    if (IN_DISCORD && consented) void enter();
  }, [enter, consented]);

  const fail = useCallback(
    (message: string) => setGate({ status: "failed", message }),
    [],
  );

  return { session, gate, enter, fail };
}

/**
 * Bot（このアプリ）を、いまのサーバーに追加する Discord の画面を開く。
 * アクティビティの中からは、SDK の openExternalLink で開く（Discord が開いてよいかを聞く）
 */
export async function openBotInstall(session: DiscordSession): Promise<void> {
  const guildId = session.sdk.guildId;
  if (!guildId) return;
  await session.sdk.commands
    .openExternalLink({ url: discordBotInstallUrl(session.clientId, guildId) })
    .catch(() => {});
}

/**
 * 視点カードの画像を、Discord の外のブラウザで開く（そこで保存してもらう）。
 * Discord の中では画像を端末に保存できず、Bot からの DM は、Bot と同じサーバーにいる人にしか届かないため。
 * サーバーが、本人のアクセストークンで画像を Discord の CDN に置き（一時的な URL）、その URL を openExternalLink で開く
 * （Discord が、開いてよいかを聞く）。openExternalLink は、スマホの Discord でも使える
 */
export async function openCardInBrowser(
  room: Room,
  image: Blob,
): Promise<void> {
  const session = await discordSession();
  const res = await request(`/api/rooms/${room.roomId}/card-link`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${room.token}`,
      "X-Discord-Token": session.accessToken,
      "Content-Type": "image/jpeg",
    },
    body: image,
  });
  if (!res.ok) {
    throw new ApiError(
      await errorMessage(
        res,
        "画像を開けませんでした。もう一度試してください。",
      ),
    );
  }
  const { url } = CardLinkResponseSchema.parse(await res.json());
  await session.sdk.commands.openExternalLink({ url });
}

/** Discord の CDN（アイコンの画像）の URL を、アクティビティの中で読める URL にする */
const DISCORD_CDN = "https://cdn.discordapp.com/";

/**
 * アクティビティの中では、CSP で外のサイトから読み込めないので、Discord のプロキシを通す。
 * Developer Portal の URL マッピングに /discord-cdn → cdn.discordapp.com を足しておく
 */
export function discordCdnUrl(url: string): string {
  return IN_DISCORD && url.startsWith(DISCORD_CDN)
    ? `/discord-cdn/${url.slice(DISCORD_CDN.length)}`
    : url;
}

// ---- Rich Presence ----

/** Rich Presence に出す中身（Discord のプロフィールに出る） */
export type Presence = {
  /** 1 行目: いまの進み具合 */
  details: string;
  /** 2 行目: Party の人数。参加者の数（観戦している人は数えない）と定員 */
  partySize: [number, number];
};

const PHASE_PRESENCE: Record<RoomState["phase"], string> = {
  lobby: "待機中",
  posting: "写真を選んでいます",
  commenting: "コメントを書いています",
  reveal: "共有中",
  result: "ふりかえり中",
};

/**
 * 部屋の状態から、Rich Presence に出す中身を作る。
 * ルーム ID・お題・写真・コメントなど、プロフィールを見た人に見せないものは入れない
 */
export function presenceOf(state: RoomState): Presence {
  const progress =
    state.phase === "reveal" && state.reveal
      ? `${PHASE_PRESENCE.reveal}（${state.reveal.photoIndex + 1} / ${state.photos.length} 枚目）`
      : PHASE_PRESENCE[state.phase];
  return {
    details: state.watching ? `観戦中 ・ ${progress}` : progress,
    partySize: [state.players.length, DISCORD_ROOM_CAPACITY],
  };
}

/**
 * 部屋の状態が変わったら、Rich Presence（Discord のプロフィールに出る「プレイ中」）を変える。
 * Discord は送る回数を制限しているので、中身が変わったときだけ送る。送れなくてもゲームは続ける
 */
export function useDiscordPresence(
  session: DiscordSession | null,
  roomState: RoomState | null,
) {
  const sent = useRef("");
  // 中身が同じなら同じ文字列になるので、これが変わったときだけ送る
  const key = roomState ? JSON.stringify(presenceOf(roomState)) : "";
  useEffect(() => {
    if (!session || !key || key === sent.current) return;
    sent.current = key;
    const presence: Presence = JSON.parse(key);
    session.sdk.commands
      .setActivity({
        activity: {
          // 0: 「プレイ中」
          type: 0,
          details: presence.details,
          // 人数の行には人数だけを出すので、state（人数の前に付く文）は送らない。
          // Party: 同じインスタンス（同じ VC で開いた人たち）を 1 つのパーティーにし、
          // 人数を「（3／8）」のように出す。ID にはインスタンスの ID を使う（部屋の ID は出さない）
          party: { id: session.sdk.instanceId, size: presence.partySize },
        },
      })
      .catch(() => {
        // 次に変わったときに、もう一度送る
        sent.current = "";
      });
  }, [session, key]);
}
