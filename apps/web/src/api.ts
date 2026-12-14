import {
  ErrorResponseSchema,
  JoinResponseSchema,
  PHOTO_MAX_BYTES,
  type PlayerName,
  type PostId,
  RESULT_SUMMARY_FIELD,
  type RoomId,
  UploadPhotoResponseSchema,
} from "@repo/shared";
import type { Room } from "./room";
import { loadClientId } from "./session";

/** 画面にそのまま出せるメッセージを持つエラー */
export class ApiError extends Error {}

const NETWORK_ERROR =
  "サーバーにつながりませんでした。もう一度試してください。";

async function request(input: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new ApiError(NETWORK_ERROR);
  }
}

/** サーバーが返したエラーのメッセージ。読めなければ null */
async function serverMessage(res: Response): Promise<string | null> {
  const result = ErrorResponseSchema.safeParse(
    await res.json().catch(() => null),
  );
  return result.success ? result.data.error : null;
}

const postJson = (input: string, body: unknown) =>
  request(input, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** 短いあいだに送りすぎて、サーバーに断られたか（少し待てば、また受け付ける） */
const TOO_MANY_REQUESTS = 429;

/** 部屋を作り、ホストとして参加する */
export async function createRoom(name: PlayerName): Promise<Room> {
  const res = await postJson("/api/rooms", {
    name,
    clientId: loadClientId(),
  });
  if (!res.ok) {
    const message =
      res.status === TOO_MANY_REQUESTS ? await serverMessage(res) : null;
    throw new ApiError(
      message
        ? `${message}。`
        : "部屋を作れませんでした。もう一度試してください。",
    );
  }
  return JoinResponseSchema.parse(await res.json());
}

/** ルーム ID の部屋に参加する */
export async function joinRoom(
  roomId: RoomId,
  name: PlayerName,
): Promise<Room> {
  const res = await postJson(`/api/rooms/${roomId}/players`, {
    name,
    clientId: loadClientId(),
  });
  if (res.status === 404) {
    throw new ApiError("そのルーム ID の部屋は見つかりませんでした。");
  }
  if (res.status === 409 || res.status === TOO_MANY_REQUESTS) {
    // 部屋がいっぱい・もう始まっている・ホストが再参加を許可していない・短いあいだに送りすぎた
    const message = await serverMessage(res);
    throw new ApiError(message ? `${message}。` : NETWORK_ERROR);
  }
  if (!res.ok) throw new ApiError(NETWORK_ERROR);
  return JoinResponseSchema.parse(await res.json());
}

/** 「退出」（ゲームの途中でもできる）。サーバーから参加者を消す */
export async function leaveRoom(room: Room): Promise<void> {
  await request(`/api/rooms/${room.roomId}/players/me`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${room.token}` },
  });
}

/**
 * 写真（processPhoto で作った JPEG）をアップロードする（posting のあいだだけ）。
 * 1 人 1 枚なので、もう一度送ると前の写真と置き換わる。写真の投稿 ID を返す
 */
export async function uploadPhoto(room: Room, photo: Blob): Promise<PostId> {
  if (photo.size > PHOTO_MAX_BYTES) {
    throw new ApiError("写真が大きすぎます。別の写真を選んでください。");
  }
  const res = await request(`/api/rooms/${room.roomId}/photos`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${room.token}`,
      "Content-Type": "image/jpeg",
    },
    body: photo,
  });
  if (!res.ok) {
    const message = await serverMessage(res);
    throw new ApiError(
      message
        ? `${message}。`
        : "写真を送れませんでした。もう一度試してください。",
    );
  }
  return UploadPhotoResponseSchema.parse(await res.json()).postId;
}

/**
 * 写真を受け取る。画面に出すときは URL.createObjectURL で object URL にし、いらなくなったら解放する
 * （<img src> に API の URL を入れると、トークンを送れないため）
 */
export async function fetchPhoto(room: Room, postId: PostId): Promise<Blob> {
  const res = await request(
    `/api/rooms/${room.roomId}/photos/${encodeURIComponent(postId)}`,
    { headers: { Authorization: `Bearer ${room.token}` } },
  );
  if (!res.ok) throw new ApiError("写真を読み込めませんでした。");
  return res.blob();
}

/**
 * Discord の部屋で結果に進んだときに、写真に虫眼鏡を重ねた画像を送る（ホストだけ）。
 * サーバーが、コメントなどの文と一緒に、1 つのメッセージにまとめて VC のチャットに送り、
 * そのあとに summary（まとめ画像。作れなかったときは null）を送る
 */
export async function postResultImages(
  room: Room,
  images: readonly { postId: PostId; image: Blob }[],
  summary: Blob | null,
): Promise<void> {
  const form = new FormData();
  for (const { postId, image } of images) {
    form.append(postId, image, `${postId}.jpg`);
  }
  if (summary) {
    form.append(RESULT_SUMMARY_FIELD, summary, `${RESULT_SUMMARY_FIELD}.jpg`);
  }
  const res = await request(`/api/rooms/${room.roomId}/result-images`, {
    method: "POST",
    headers: { Authorization: `Bearer ${room.token}` },
    body: form,
  });
  if (!res.ok) {
    throw new ApiError(
      (await serverMessage(res)) ?? "VC のチャットに送れませんでした",
    );
  }
}

/** 視点カードの画像を、自分の Discord の DM に送る（Discord の部屋の、ふりかえりのあいだだけ） */
export async function sendCardToDm(room: Room, image: Blob): Promise<void> {
  const res = await request(`/api/rooms/${room.roomId}/dm-image`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${room.token}`,
      "Content-Type": "image/jpeg",
    },
    body: image,
  });
  if (!res.ok) {
    const message = await serverMessage(res);
    throw new ApiError(
      message
        ? `${message}。`
        : "DM に送れませんでした。もう一度試してください。",
    );
  }
}

/**
 * 前に入っていた部屋に戻れるか確かめる。部屋がなくなっていたり、待機・ふりかえりで接続が切れたままになって
 * 退出したことになっていたりしたら false
 */
export async function canReconnect(room: Room): Promise<boolean> {
  const res = await request(`/api/rooms/${room.roomId}/players/me`, {
    headers: { Authorization: `Bearer ${room.token}` },
  });
  if (res.status === 404 || res.status === 401) return false;
  if (!res.ok) throw new ApiError(NETWORK_ERROR);
  return true;
}

/** ルーム ID の部屋があるか確かめる */
export async function roomExists(roomId: RoomId): Promise<boolean> {
  const res = await request(`/api/rooms/${roomId}`);
  if (res.status === 404) return false;
  if (!res.ok) throw new ApiError(NETWORK_ERROR);
  return true;
}
