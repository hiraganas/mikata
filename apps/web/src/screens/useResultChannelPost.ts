import {
  PHOTO_MAX_BYTES,
  type Photo,
  RESULT_SUMMARY_MAX_BYTES,
  type RoomState,
} from "@repo/shared";
import { useEffect, useRef } from "react";
import { fetchPhoto, postResultImages } from "../api";
import { personOf, toCardPhoto } from "../card/cardPhoto";
import { renderAllCardsImage } from "../card/viewpointCard";
import { composeMagnifierPhoto } from "../photo/drawImage";
import { loadRoomPhoto } from "../photo/RoomPhoto";
import type { Room } from "../room";

/**
 * 全部の写真の視点カードを 1 枚に並べた「まとめ画像」（結果画面の「まとめて保存」と同じもの）。
 * 作れなかったとき・大きすぎたときは null（写真ごとの画像だけを送る）
 */
async function summaryImage(
  room: Room,
  roomState: RoomState,
): Promise<Blob | null> {
  try {
    const cards = await Promise.all(
      roomState.photos.map((p) => toCardPhoto(room, roomState, p)),
    );
    const image = await renderAllCardsImage(
      cards,
      roomState.prompt,
      new Date(),
    );
    if (image.size <= RESULT_SUMMARY_MAX_BYTES) return image;
    console.error("まとめ画像が大きすぎるので、送りません", image.size);
  } catch (e) {
    console.error("まとめ画像を作れませんでした", e);
  }
  return null;
}

/**
 * Discord の部屋で結果（result）に進んだら、ホストの画面で、写真ごとに虫眼鏡を重ねた画像を作り、サーバーに送る。
 * サーバーは、その画像とコメントの文を、1 つのメッセージにまとめて VC のチャットに送る（ルートの CLAUDE.md の「Discord Activity」）。
 * そのあとに送る、まとめ画像も一緒に作って送る（Discord の中では画像を端末に保存できないため）。
 * 虫眼鏡は、目のボタンで隠したものも全部描く（隠すのは自分の画面だけのため）。
 * 送れなくてもゲームは止めない。同じゲームで 2 回送らないよう、サーバーでも確かめる
 * （ホストが閉じて、ほかの人がホストになったときは、その人の画面から送る）
 */
export function useResultChannelPost(
  room: Room,
  roomState: RoomState | null,
  isHost: boolean,
) {
  const discord = roomState?.discord;
  const enabled =
    isHost &&
    roomState?.phase === "result" &&
    !roomState.watching &&
    discord?.canPost === true &&
    discord.postToChannel &&
    discord.botInGuild !== false &&
    roomState.photos.length > 0;
  // 同じ結果で 2 回作らない（部屋の状態が届くたびに呼ばれるため）。「もう一度」で結果が変われば、また送る
  const sentFor = useRef<string | null>(null);
  const photos = roomState?.photos;
  const key = photos?.map((p) => p.id).join(",") ?? "";

  useEffect(() => {
    if (!enabled || !roomState || !photos || sentFor.current === key) return;
    sentFor.current = key;
    void (async () => {
      try {
        // 写真に虫眼鏡を重ねた画像。作れなかったとき・大きすぎたときは、もとの写真を送る
        const imageOf = async (photo: Photo): Promise<Blob> => {
          const marks = photo.comments.flatMap((c) =>
            c.point
              ? [{ ...personOf(roomState, c.authorId), point: c.point }]
              : [],
          );
          try {
            const url = await loadRoomPhoto(room, photo.id);
            const image = await composeMagnifierPhoto(url, marks);
            if (image.size <= PHOTO_MAX_BYTES) return image;
          } catch (e) {
            console.error("写真に虫眼鏡を重ねた画像を作れませんでした", e);
          }
          return fetchPhoto(room, photo.id);
        };
        const images = await Promise.all(
          photos.map(async (photo) => ({
            postId: photo.id,
            image: await imageOf(photo),
          })),
        );
        await postResultImages(
          room,
          images,
          await summaryImage(room, roomState),
        );
      } catch (e) {
        console.error("VC のチャットに送る画像を送れませんでした", e);
      }
    })();
  }, [enabled, photos, key, room, roomState]);
}
