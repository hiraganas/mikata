import type { MagnifierSize } from "@repo/shared";
import m01 from "../assets/avatars_magnifier/01.webp";
import m02 from "../assets/avatars_magnifier/02.webp";
import m03 from "../assets/avatars_magnifier/03.webp";
import m04 from "../assets/avatars_magnifier/04.webp";
import m05 from "../assets/avatars_magnifier/05.webp";
import m06 from "../assets/avatars_magnifier/06.webp";
import magnifierUrl from "../assets/magnifier.webp";

// 写真の上に置く虫眼鏡の絵と、その形（大きさ・柄の先）。
// 画面の虫眼鏡（Magnifier.tsx・Magnifier.css）と、画像に描く虫眼鏡（drawImage.ts）の両方で使う。
// Magnifier.css にも同じ値を書いているので、絵を描き直したら、両方を直す

/** アバターが虫眼鏡を持っている絵（番号はアバター（src/assets/avatars）と同じ） */
export const AVATAR_MAGNIFIER_ART: readonly string[] = [
  m01,
  m02,
  m03,
  m04,
  m05,
  m06,
];

/** 虫眼鏡だけの絵（Discord のアイコンがある人に使い、柄の先にアイコンを小さく出す） */
export const PLAIN_MAGNIFIER_ART = magnifierUrl;

/**
 * 虫眼鏡の大きさの基準。写真の幅と高さを足してこの長さ（px）のとき、下の幅（中）で出す。
 * 写真を出す大きさに合わせて、虫眼鏡も同じ割合で大きさを変える（Magnifier.css の --magnifier-px）
 */
export const MAGNIFIER_BASE_SIZE = 680;

/** 小・中・大の倍率（Magnifier.css の --magnifier-scale） */
export const MAGNIFIER_SCALES: Record<MagnifierSize, number> = {
  small: 0.7,
  medium: 1,
  large: 1.5,
};

/**
 * アバターが虫眼鏡を持っている絵の形（Magnifier.css の .magnifier-character）。
 * width は基準の大きさのときの幅（px）。anchorX・anchorY は、虫眼鏡を動かすときに指（カーソル）でつかむ柄の先
 * （羽に隠れた柄の下のほう）。lensX・lensY は、置いた場所に合わせるレンズの真ん中。どれも絵の幅・高さに対する割合
 */
export const CHARACTER_MAGNIFIER = {
  width: 72,
  aspect: 1680 / 1202,
  anchorX: 0.62,
  anchorY: 0.92,
  lensX: 0.775,
  lensY: 0.313,
} as const;

/**
 * 虫眼鏡だけの絵の形（Magnifier.css の .magnifier）。
 * 置いた場所に合わせるのは、レンズの真ん中（lensX・lensY）。指（カーソル）でつかむのは、柄の先（絵の幅の anchorX、高さのいちばん下）。
 * その左に、Discord のアイコン（avatarSize）を少し重ねて出す。
 * avatarDx・avatarDy は、柄の先からアイコンの左上までのずれ（基準の大きさのときの px）
 */
export const PLAIN_MAGNIFIER = {
  width: 34,
  aspect: 1172 / 1779,
  anchorX: 0.177,
  anchorY: 1,
  lensX: 0.5,
  lensY: 0.323,
  avatarSize: 20,
  avatarDx: -18,
  avatarDy: -12,
} as const;

/**
 * 柄の先から、レンズの真ん中までのずれ（基準の大きさのときの px。右・下が正）。
 * 虫眼鏡を置くとき、指（カーソル）は柄の先をつかみ、置く場所はレンズの真ん中にするので、このぶんずらす。
 * plain は、虫眼鏡だけの絵（Discord のアイコンがある人）か
 */
export function tipToLens(
  plain: boolean,
  size: MagnifierSize,
): { x: number; y: number } {
  const shape = plain ? PLAIN_MAGNIFIER : CHARACTER_MAGNIFIER;
  const w = shape.width * MAGNIFIER_SCALES[size];
  const h = w / shape.aspect;
  return {
    x: (shape.lensX - shape.anchorX) * w,
    y: (shape.lensY - shape.anchorY) * h,
  };
}

/**
 * 写真を拡大しているときに、写真の端より外に動かしてよい量（基準の大きさのときの px。photoZoom.ts の ZoomReach）。
 * 柄の先からレンズの真ん中までのずれ（tipToLens）のうち、大の虫眼鏡で、2 つの絵のずれの大きいほうを使う。
 * 虫眼鏡の大きさや絵で変えず、いつもこの量にする（小・中でも、置きやすいように広めに空ける）
 */
export const MAGNIFIER_ZOOM_REACH = (() => {
  const a = tipToLens(false, "large");
  const b = tipToLens(true, "large");
  const larger = (u: number, v: number) => (Math.abs(u) >= Math.abs(v) ? u : v);
  return { x: larger(a.x, b.x), y: larger(a.y, b.y) };
})();
