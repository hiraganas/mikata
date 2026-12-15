import type { CommentPoint, PostId } from "@repo/shared";
import { Expand, ImageOff, ZoomIn, ZoomOut } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { fetchPhoto } from "../api";
import type { Room } from "../room";
import { MAGNIFIER_BASE_SIZE, MAGNIFIER_ZOOM_REACH } from "./magnifierArt";
import { PhotoViewer } from "./PhotoViewer";
import { ZOOM_MAX } from "./photoZoom";
import { usePhotoZoom } from "./usePhotoZoom";
import "./RoomPhoto.css";

// 部屋の写真を、サーバーからトークンを付けて受け取って出す（<img src> に API の URL を入れると、トークンを送れないため）。
// 投稿 ID は写真を選び直すたびに変わり、同じ ID の写真は変わらないので、一度受け取った写真は object URL のまま覚えておく。
// コメント → ひっくり返し → 結果と画面が変わっても、読み込み直さずにすぐ出せる

/** 投稿 ID ごとの、写真の object URL */
const cache = new Map<string, Promise<string>>();

/** 部屋の写真を受け取り、object URL を返す（一度受け取った写真は覚えておく）。画像に描くときにも使う */
export function loadRoomPhoto(room: Room, postId: PostId): Promise<string> {
  const key = `${room.roomId}/${postId}`;
  let url = cache.get(key);
  if (!url) {
    url = fetchPhoto(room, postId).then((blob) => URL.createObjectURL(blob));
    // 読み込めなかったら覚えず、次に出すときにもう一度受け取る
    url.catch(() => cache.delete(key));
    cache.set(key, url);
  }
  return url;
}

/** 覚えている写真を全部捨てる。部屋から出たときに呼ぶ */
export function clearRoomPhotos() {
  for (const url of cache.values()) {
    url.then(
      (u) => URL.revokeObjectURL(u),
      () => {},
    );
  }
  cache.clear();
}

type Props = {
  room: Room;
  postId: PostId;
  alt: string;
  /** 写真の枠の大きさを変えるクラス（room-photo の後ろに付ける） */
  className?: string;
  /** 写真の上に重ねるもの（虫眼鏡など）。写真の絵と同じ大きさの箱の中に置くので、割合（%）で位置を決められる */
  children?: ReactNode;
  /**
   * 渡すと、写真を押せるようにし、虫眼鏡を置く場所（レンズの真ん中。写真の幅・高さに対する割合）を受け取る。
   * null は、ピンチで拡大し始めたときに、押す前に置いていなかったことを伝える（下の pickedPoint）
   */
  onPick?: (point: Pick<CommentPoint, "x" | "y"> | null) => void;
  /**
   * いま虫眼鏡を置いている場所。2 本指でピンチを始めたときに、1 本目の指で動かした虫眼鏡を、ここに戻す
   * （ピンチのたびに、虫眼鏡が指の場所に動かないように）
   */
  pickedPoint?: Pick<CommentPoint, "x" | "y"> | null;
  /**
   * 押した場所（指・カーソルがつかむ柄の先）から、置く場所（レンズの真ん中）までのずれ
   * （虫眼鏡の基準の大きさのときの px。magnifierArt.ts の tipToLens）。置く場所は写真の中に収める
   */
  pickOffset?: { x: number; y: number };
  /** 写真を押せるときの、読み上げ用の説明 */
  pickLabel?: string;
  /**
   * true なら、写真からはみ出した虫眼鏡の絵（鳥の絵・柄）まで、拡大していないときに全部が枠に収まるようにする
   * （必要なら写真を少し小さくする）。拡大しても、虫眼鏡の絵の端より外には動かさない（共有の写真）
   */
  fitMagnifiers?: boolean;
  /**
   * true なら、写真を押したら、画面いっぱいに出す（PhotoViewer）。小さく出している写真（待ち画面など）で使う。
   * 小さい枠のままでは拡大しない（画面いっぱいに出したほうで拡大する）
   */
  expandable?: boolean;
};

/** 押した場所を、写真の幅・高さに対する割合にする（小数 4 桁まで） */
const toRatio = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;

/**
 * 押した場所（柄の先）から、虫眼鏡を置く場所（レンズの真ん中）を、写真の幅・高さに対する割合で出す。
 * レンズの真ん中が写真の外に出るところは、端に寄せる（柄の先は写真の外に出てよいので、レンズは写真の端まで届く）。
 * offset は柄の先からレンズの真ん中までのずれ。虫眼鏡は写真の大きさに合わせて大きさを変えるので、写真の大きさで換算する
 */
function pointIn(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  offset: { x: number; y: number },
): Pick<CommentPoint, "x" | "y"> | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const unit = (r.width + r.height) / MAGNIFIER_BASE_SIZE;
  return {
    x: toRatio((clientX - r.left + offset.x * unit) / r.width),
    y: toRatio((clientY - r.top + offset.y * unit) / r.height),
  };
}

const NO_OFFSET = { x: 0, y: 0 };

type Loaded = { postId: PostId; url: string } | { postId: PostId; error: true };

/**
 * 部屋の写真。切り取らず、全体が見えるように出す。
 * 写真の絵とぴったり同じ大きさの箱（.room-photo-box）を枠の真ん中に置き、虫眼鏡などはその箱の中に重ねる
 */
export function RoomPhoto({
  room,
  postId,
  alt,
  className,
  children,
  onPick,
  pickOffset = NO_OFFSET,
  pickLabel,
  pickedPoint = null,
  fitMagnifiers = false,
  expandable = false,
}: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [expanded, setExpanded] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const pickRef = useRef<HTMLButtonElement>(null);
  // 1 本目の指（マウス）で押す前に置いていた場所。ピンチになったら、ここに戻す。
  // 押していないあいだは undefined（ピンチになっても戻さない）
  const pickStartRef = useRef<Pick<CommentPoint, "x" | "y"> | null | undefined>(
    undefined,
  );
  // 写真の縦横比（幅 / 高さ）。読み込めるまでは分からない
  const [aspect, setAspect] = useState<{ postId: PostId; ratio: number }>();
  const { roomId, token, playerId } = room;

  useEffect(() => {
    let active = true;
    loadRoomPhoto({ roomId, token, playerId }, postId).then(
      (url) => active && setLoaded({ postId, url }),
      () => active && setLoaded({ postId, error: true }),
    );
    return () => {
      active = false;
    };
  }, [roomId, token, playerId, postId]);

  // 前の写真の読み込みの結果は使わない
  const current = loaded?.postId === postId ? loaded : null;
  const ratio = aspect?.postId === postId ? aspect.ratio : null;
  const ready = !!current && "url" in current;
  const canZoom = !expandable && ready;
  const {
    zoom,
    scale,
    animate,
    pinchingRef,
    pointerHandlers,
    zoomIn,
    zoomOut,
  } = usePhotoZoom({
    frameRef,
    boxRef,
    postId,
    loaded: ready,
    enabled: canZoom,
    picking: !!onPick,
    // 虫眼鏡を置くときは、拡大したときに、写真の端より外にも動かせるようにする（レンズを写真の端まで届かせる）
    reach: onPick ? MAGNIFIER_ZOOM_REACH : undefined,
    fitMagnifiers,
    onPinchStart: () => {
      if (onPick && pickStartRef.current !== undefined) {
        onPick(pickStartRef.current);
        pickStartRef.current = undefined;
      }
    },
    // 拡大しているときは、マウスのドラッグで写真を動かすので、虫眼鏡はクリックした場所に置く
    onTap: (clientX, clientY) => {
      const el = pickRef.current;
      if (!onPick || !el) return;
      const p = pointIn(el, clientX, clientY, pickOffset);
      if (p) onPick(p);
    },
  });
  const zoomed = zoom.scale > 1;
  // 拡大していなくても、共有で、虫眼鏡の絵まで枠に収めるために、小さくして動かしていることがある（fitMagnifiers）
  const moved = scale !== 1 || zoom.tx !== 0 || zoom.ty !== 0;
  const boxStyle = {
    ...(ratio && { "--ratio": ratio }),
    // 左上を基準に動かす（photoZoom.ts）。虫眼鏡も箱の中にあるので、写真と一緒に大きくなる
    ...(moved && {
      transform: `translate(${zoom.tx}px, ${zoom.ty}px) scale(${scale})`,
    }),
  } as CSSProperties;
  return (
    <div
      ref={frameRef}
      className={`room-photo${className ? ` ${className}` : ""}${zoomed ? " zoomed" : ""}`}
      {...(canZoom ? pointerHandlers : {})}
    >
      {current && "url" in current ? (
        <div
          ref={boxRef}
          className={`room-photo-box${animate ? " animate" : ""}`}
          style={boxStyle}
        >
          <img
            src={current.url}
            alt={alt}
            className="room-photo-image"
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalHeight > 0) {
                setAspect({
                  postId,
                  ratio: img.naturalWidth / img.naturalHeight,
                });
              }
            }}
          />
          {onPick && (
            // 押したらすぐ、カーソル・指の指すところに虫眼鏡を置き、押したまま動かすと虫眼鏡もついてくる（ドラッグ）。
            // 離したところに置いたままにする。マウスでも指でも同じ（写真の上では、CSS でスクロールを止めている）。
            // キーボードで押したとき（detail が 0）は、真ん中に置く
            <button
              type="button"
              ref={pickRef}
              className="room-photo-pick"
              aria-label={pickLabel}
              onPointerDown={(e) => {
                // 2 本目の指はピンチ（usePhotoZoom.ts）に使うので、虫眼鏡は置かない。
                // 拡大しているときのマウスは、ドラッグで写真を動かし、クリックで置く（usePhotoZoom.ts の onTap）
                if (
                  e.button !== 0 ||
                  !e.isPrimary ||
                  pinchingRef.current ||
                  (zoomed && e.pointerType !== "touch")
                ) {
                  return;
                }
                pickStartRef.current = pickedPoint;
                // 押したまま写真の外に出ても、ついてくるようにする
                e.currentTarget.setPointerCapture(e.pointerId);
                const p = pointIn(
                  e.currentTarget,
                  e.clientX,
                  e.clientY,
                  pickOffset,
                );
                if (p) onPick(p);
              }}
              onPointerMove={(e) => {
                if (
                  !e.isPrimary ||
                  pinchingRef.current ||
                  !e.currentTarget.hasPointerCapture(e.pointerId)
                ) {
                  return;
                }
                const p = pointIn(
                  e.currentTarget,
                  e.clientX,
                  e.clientY,
                  pickOffset,
                );
                if (p) onPick(p);
              }}
              onPointerUp={() => {
                pickStartRef.current = undefined;
              }}
              onPointerCancel={() => {
                pickStartRef.current = undefined;
              }}
              onClick={(e) => {
                // マウス・指は、押したときとドラッグで置いている（離したあとの click では置き直さない）
                if (e.detail === 0) onPick({ x: 0.5, y: 0.5 });
              }}
            />
          )}
          {children}
        </div>
      ) : current ? (
        <p className="room-photo-message with-icon">
          <ImageOff size={18} aria-hidden="true" />
          写真を読み込めませんでした
        </p>
      ) : (
        <p className="room-photo-message">写真を読み込んでいます…</p>
      )}
      {canZoom && (
        // 拡大のボタン。写真と一緒には大きくしないので、箱の外（枠の右下）に置く
        <div className="room-photo-zoom">
          <button
            type="button"
            className="room-photo-zoom-button"
            onClick={zoomOut}
            disabled={!zoomed}
            aria-label="写真を縮小"
            title="縮小"
          >
            <ZoomOut size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="room-photo-zoom-button"
            onClick={zoomIn}
            disabled={zoom.scale >= ZOOM_MAX}
            aria-label="写真を拡大"
            title="拡大（ホイールでも）"
          >
            <ZoomIn size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      {expandable && ready && (
        <>
          {/* 写真全体を覆う透明なボタン。押したら、画面いっぱいに出す */}
          <button
            type="button"
            className="room-photo-expand"
            aria-label="写真を画面いっぱいに出す"
            title="大きく見る"
            onClick={() => setExpanded(true)}
          >
            <span className="room-photo-expand-icon">
              <Expand size={14} aria-hidden="true" />
            </span>
          </button>
          <PhotoViewer
            open={expanded}
            onClose={() => setExpanded(false)}
            room={room}
            postId={postId}
            alt={alt}
          >
            {children}
          </PhotoViewer>
        </>
      )}
    </div>
  );
}
