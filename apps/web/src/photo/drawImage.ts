import { type CommentPoint, PHOTO_MAX_LONG_SIDE } from "@repo/shared";
import { avatarArt } from "../avatar/Avatar";
import { discordCdnUrl } from "../discord";
import {
  AVATAR_MAGNIFIER_ART,
  CHARACTER_MAGNIFIER,
  MAGNIFIER_BASE_SIZE,
  MAGNIFIER_SCALES,
  PLAIN_MAGNIFIER,
  PLAIN_MAGNIFIER_ART,
} from "./magnifierArt";
import { PHOTO_QUALITY } from "./photoConfig";

// 写真・虫眼鏡・アバターを canvas に描く（結果の画像の保存と、Discord に送る画像で使う）。
// 虫眼鏡は、画面（Magnifier.tsx）と同じ形・同じ割合の大きさで描く。
// 描く画像は、どれも同じオリジンのもの（アプリの中の絵・部屋の写真の object URL・/discord-cdn のアイコン）にする。
// 外のサイトの画像を描くと、canvas から画像を書き出せなくなるため

/** 写真の上に描く虫眼鏡 1 つ */
export type MagnifierMark = {
  /** 置いた場所（写真の幅・高さに対する割合）と大きさ */
  point: CommentPoint;
  /** 書いた人のアバターの番号 */
  avatar: number;
  /** 書いた人の Discord のアイコン（Discord の部屋だけ） */
  avatarUrl: string | null;
};

/** 描く範囲（canvas の座標） */
export type Rect = { x: number; y: number; w: number; h: number };

/** 画像を読み込む */
export async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await img.decode();
  return img;
}

/** 読み込んだアバター。round は Discord のアイコン（丸く切って枠いっぱいに描く） */
export type AvatarImage = { image: HTMLImageElement; round: boolean };

/**
 * アバターを読み込む。Discord のアイコンがあればそれを、なければ（読み込めなければ）イラストを使う。
 * 同じオリジン（/discord-cdn）で読めるアイコンだけを使う
 */
export async function loadAvatar(
  avatar: number,
  avatarUrl: string | null,
): Promise<AvatarImage> {
  const icon = avatarUrl ? discordCdnUrl(avatarUrl) : null;
  if (icon?.startsWith("/")) {
    try {
      return { image: await loadImage(icon), round: true };
    } catch {
      // イラストにする
    }
  }
  return { image: await loadImage(avatarArt(avatar)), round: false };
}

/** アバターを描く。Discord のアイコンは丸く切り、イラスト（まわりが透明）はそのまま描く */
export function drawAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: AvatarImage,
  x: number,
  y: number,
  size: number,
) {
  if (!avatar.round) {
    ctx.drawImage(avatar.image, x, y, size, size);
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  // 枠いっぱいに描く（はみ出す分は切る）
  const { naturalWidth: w, naturalHeight: h } = avatar.image;
  const side = Math.min(w, h);
  ctx.drawImage(
    avatar.image,
    (w - side) / 2,
    (h - side) / 2,
    side,
    side,
    x,
    y,
    size,
    size,
  );
  ctx.restore();
}

/**
 * まわりに白いふちと薄い影を付けて描く（どんな写真の上でも見えるように。Magnifier.css の filter と同じ）。
 * unit は虫眼鏡の 1px の大きさ。canvas の影は拡大・縮小の影響を受けないので、いまの拡大率も掛ける
 */
function drawWithEdge(
  ctx: CanvasRenderingContext2D,
  unit: number,
  draw: () => void,
) {
  const k = unit * ctx.getTransform().a;
  ctx.save();
  ctx.shadowColor = "rgb(0 0 0 / 0.35)";
  ctx.shadowBlur = 3 * k;
  ctx.shadowOffsetY = 1 * k;
  draw();
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = "#fff";
  ctx.shadowBlur = 1.5 * k;
  draw();
  ctx.shadowBlur = 1 * k;
  draw();
  ctx.restore();
  draw();
}

/** 絵を読み込んだ虫眼鏡（loadMagnifiers） */
export type LoadedMagnifier = {
  mark: MagnifierMark;
  art: HTMLImageElement;
  /** Discord のアイコン。あれば虫眼鏡だけの絵を描き、柄の先にアイコンを出す */
  discordIcon: AvatarImage | null;
};

/** 虫眼鏡の絵を読み込む（描く順番は、コメントの順のまま） */
export async function loadMagnifiers(
  marks: readonly MagnifierMark[],
): Promise<LoadedMagnifier[]> {
  return Promise.all(
    marks.map(async (mark) => {
      const icon = mark.avatarUrl
        ? await loadAvatar(mark.avatar, mark.avatarUrl)
        : null;
      // Discord のアイコンがあれば虫眼鏡だけの絵、なければアバターが虫眼鏡を持っている絵
      const discordIcon = icon?.round ? icon : null;
      const art = await loadImage(
        discordIcon
          ? PLAIN_MAGNIFIER_ART
          : (AVATAR_MAGNIFIER_ART[mark.avatar] ??
              (AVATAR_MAGNIFIER_ART[0] as string)),
      );
      return { mark, art, discordIcon };
    }),
  );
}

/** 虫眼鏡の絵と、柄の先の Discord のアイコンを描く範囲。photo は写真を描いた範囲 */
function magnifierLayout(m: LoadedMagnifier, photo: Rect) {
  const unit = (photo.w + photo.h) / MAGNIFIER_BASE_SIZE;
  const shape = m.discordIcon ? PLAIN_MAGNIFIER : CHARACTER_MAGNIFIER;
  const w = shape.width * unit * MAGNIFIER_SCALES[m.mark.point.size];
  const h = w / shape.aspect;
  // レンズの真ん中を、置いた場所に合わせる
  const art: Rect = {
    x: photo.x + m.mark.point.x * photo.w - w * shape.lensX,
    y: photo.y + m.mark.point.y * photo.h - h * shape.lensY,
    w,
    h,
  };
  // 柄の先の左に、Discord のアイコンを小さく出す（小・中・大では大きさを変えない）
  const icon: Rect | null = m.discordIcon
    ? {
        x:
          art.x + w * PLAIN_MAGNIFIER.anchorX + PLAIN_MAGNIFIER.avatarDx * unit,
        y: art.y + h + PLAIN_MAGNIFIER.avatarDy * unit,
        w: PLAIN_MAGNIFIER.avatarSize * unit,
        h: PLAIN_MAGNIFIER.avatarSize * unit,
      }
    : null;
  return { unit, art, icon };
}

/**
 * 写真と、写真からはみ出した虫眼鏡の絵を合わせた範囲（画面の fitMagnifiers と同じ。視点カードで、絵まで枠に収めるため）。
 * 絵のまわりの白いふちと影のぶん、少し広げる
 */
export function magnifiersBounds(
  loaded: readonly LoadedMagnifier[],
  photo: Rect,
): Rect {
  let left = photo.x;
  let top = photo.y;
  let right = photo.x + photo.w;
  let bottom = photo.y + photo.h;
  for (const m of loaded) {
    const { unit, art, icon } = magnifierLayout(m, photo);
    const edge = 3 * unit;
    for (const r of icon ? [art, icon] : [art]) {
      left = Math.min(left, r.x - edge);
      top = Math.min(top, r.y - edge);
      right = Math.max(right, r.x + r.w + edge);
      bottom = Math.max(bottom, r.y + r.h + edge);
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * 虫眼鏡の絵が写真からはみ出しているときに、写真の上下左右に空ける余白の幅（photo と同じ単位）。
 * いちばん大きくはみ出した向きの幅に、上下左右をそろえる（写真が片寄って見えないように）。はみ出していなければ 0
 */
export function magnifiersMargin(
  loaded: readonly LoadedMagnifier[],
  photo: Rect,
): number {
  const out = magnifiersBounds(loaded, photo);
  return Math.max(
    0,
    photo.x - out.x,
    photo.y - out.y,
    out.x + out.w - (photo.x + photo.w),
    out.y + out.h - (photo.y + photo.h),
  );
}

/** 読み込んだ虫眼鏡を、写真の上に描く。photo は写真を描いた範囲 */
export function drawLoadedMagnifiers(
  ctx: CanvasRenderingContext2D,
  loaded: readonly LoadedMagnifier[],
  photo: Rect,
) {
  for (const m of loaded) {
    const { unit, art, icon } = magnifierLayout(m, photo);
    drawWithEdge(ctx, unit, () => {
      ctx.drawImage(m.art, art.x, art.y, art.w, art.h);
      if (m.discordIcon && icon) {
        drawAvatar(ctx, m.discordIcon, icon.x, icon.y, icon.w);
      }
    });
  }
}

/**
 * 写真の上に虫眼鏡を描く。photo は写真を描いた範囲。
 * 大きさは、画面と同じく写真の幅と高さから決める（どの大きさの画像でも、写真に対して同じ大きさになる）
 */
export async function drawMagnifiers(
  ctx: CanvasRenderingContext2D,
  marks: readonly MagnifierMark[],
  photo: Rect,
) {
  drawLoadedMagnifiers(ctx, await loadMagnifiers(marks), photo);
}

/** canvas を JPEG にする */
export function canvasToJpeg(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("画像を作れませんでした")),
      "image/jpeg",
      quality,
    );
  });
}

/** 大きさを決めて canvas を作り、2D の描き方を返す */
export function createCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作れませんでした");
  return { canvas, ctx };
}

/**
 * 写真に虫眼鏡を重ねた画像（JPEG）を、写真のもとの大きさで作る。Discord の VC のチャットに送る画像
 */
export async function composeMagnifierPhoto(
  photoUrl: string,
  marks: readonly MagnifierMark[],
): Promise<Blob> {
  const [photo, loaded] = await Promise.all([
    loadImage(photoUrl),
    loadMagnifiers(marks),
  ]);
  const w = photo.naturalWidth;
  const h = photo.naturalHeight;
  // 虫眼鏡の絵が写真からはみ出していれば、上下左右に同じ幅の余白を足して、絵が切れないようにする（視点カードと同じ）。
  // サーバーは長い辺が PHOTO_MAX_LONG_SIDE までの画像しか受け付けないので、超えたら全体を縮める
  const margin = magnifiersMargin(loaded, { x: 0, y: 0, w, h });
  const k = Math.min(1, PHOTO_MAX_LONG_SIDE / (Math.max(w, h) + margin * 2));
  const { canvas, ctx } = createCanvas(
    Math.min(PHOTO_MAX_LONG_SIDE, (w + margin * 2) * k),
    Math.min(PHOTO_MAX_LONG_SIDE, (h + margin * 2) * k),
  );
  if (margin > 0) {
    // 余白は、画面の写真の枠と同じ色にする（高コントラストモードでも、ふつうの色のまま。視点カードと同じく :root から読む）
    ctx.fillStyle =
      getComputedStyle(document.documentElement)
        .getPropertyValue("--photo-bg")
        .trim() || "#ebe7df";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const rect = { x: margin * k, y: margin * k, w: w * k, h: h * k };
  ctx.drawImage(photo, rect.x, rect.y, rect.w, rect.h);
  drawLoadedMagnifiers(ctx, loaded, rect);
  // 写真を送るときと同じ画質にする（大きさの上限 PHOTO_MAX_BYTES に収まるように）
  return canvasToJpeg(canvas, PHOTO_QUALITY);
}
