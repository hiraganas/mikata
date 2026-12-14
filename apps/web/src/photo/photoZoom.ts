// 写真の枠の中での拡大（RoomPhoto.tsx）。拡大の状態の計算だけを置く。
// 写真の箱（.room-photo-box）を、左上を基準に translate(tx, ty) scale(base * scale) で動かす。
// - base: 拡大していないときの倍率。ふだんは 1。共有では、写真からはみ出した虫眼鏡の絵まで枠に収まるよう、1 より小さくすることがある
// - scale: 使う人が拡大した倍率（1〜ZOOM_MAX）。base に掛ける
// - tx・ty: 箱を動かす量（px）
// 動かせる範囲は、枠（見えているところ）と、中身（写真の箱に、虫眼鏡の絵や、虫眼鏡を置くための余白を足した範囲）で決める。
// 中身が枠より小さい向きでは、真ん中に置く。大きい向きでは、枠の外にすき間が見えないように収める

/** 拡大の最大の倍率（仮の値） */
export const ZOOM_MAX = 4;

/** ＋・−のボタンを 1 回押したときに、倍率を何倍にするか（仮の値） */
export const ZOOM_BUTTON_STEP = 2;

export type PhotoZoom = { scale: number; tx: number; ty: number };

export const NO_ZOOM: PhotoZoom = { scale: 1, tx: 0, ty: 0 };

type Point = { x: number; y: number };

/** 箱の左上を 0 にした範囲（拡大していないときの箱の px） */
export type Extent = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type ZoomGeometry = {
  /** 枠の幅・高さ */
  frameW: number;
  frameH: number;
  /** 拡大していないときの、枠の中の箱の左上（transform を掛ける前の位置） */
  boxLeft: number;
  boxTop: number;
  /** 中身の範囲。写真の箱（0, 0, 幅, 高さ）に、虫眼鏡の絵などを足した範囲。倍率と一緒に大きくなる */
  content: Extent;
  /** 中身の下に足す余白（画面の px）。倍率では大きくしない */
  bottomMargin: number;
  /** true なら、拡大していないときに、中身が全部枠に収まるよう、必要なら写真を小さくする（base） */
  fit: boolean;
};

/** 拡大していないときの倍率（base）。fit なら、中身が枠に収まる倍率（1 まで） */
export function baseScale(geo: ZoomGeometry): number {
  if (!geo.fit) return 1;
  const w = geo.content.right - geo.content.left;
  const h = geo.content.bottom - geo.content.top;
  if (w <= 0 || h <= 0) return 1;
  return Math.min(1, geo.frameW / w, (geo.frameH - geo.bottomMargin) / h);
}

/** 倍率を 1〜ZOOM_MAX に収める。1 にごく近いときは 1 にする（ピンチで戻したときに、少しだけ拡大したまま残らないように） */
function clampScale(scale: number): number {
  const s = Math.min(ZOOM_MAX, Math.max(1, scale));
  return s < 1.01 ? 1 : s;
}

/**
 * 1 つの向きで、動かす量を収める。
 * frame は枠の長さ、off は箱の位置、c0・c1 は中身の始まりと終わり（箱の px）、s は倍率、margin は終わりに足す余白（画面の px）
 */
function clampAxis(
  t: number,
  frame: number,
  off: number,
  c0: number,
  c1: number,
  s: number,
  margin: number,
): number {
  const len = (c1 - c0) * s + margin;
  // 中身が枠に収まるときは、真ん中に置く。収まらないときは、中身の外が枠の中に見えないようにする
  const v =
    len <= frame
      ? (frame - len) / 2 - off - c0 * s
      : Math.min(-off - c0 * s, Math.max(frame - off - c1 * s - margin, t));
  // -0 を 0 にする
  return v + 0;
}

/** 動かす量を、枠と中身に合わせて収める */
export function clampZoom(zoom: PhotoZoom, geo: ZoomGeometry): PhotoZoom {
  const scale = clampScale(zoom.scale);
  const s = baseScale(geo) * scale;
  const c = geo.content;
  return {
    scale,
    tx: clampAxis(zoom.tx, geo.frameW, geo.boxLeft, c.left, c.right, s, 0),
    ty: clampAxis(
      zoom.ty,
      geo.frameH,
      geo.boxTop,
      c.top,
      c.bottom,
      s,
      geo.bottomMargin,
    ),
  };
}

/**
 * 枠の中の 1 点（枠の左上を 0 にした px）を動かさずに、使う人の倍率を scale にする。
 * ピンチ・ホイールでは指・カーソルの場所、ボタンでは枠の真ん中を渡す
 */
export function zoomAround(
  zoom: PhotoZoom,
  scale: number,
  at: Point,
  geo: ZoomGeometry,
): PhotoZoom {
  const base = baseScale(geo);
  const s = base * zoom.scale;
  const next = clampScale(scale);
  const s2 = base * next;
  // その点が、箱の中のどこか（箱の px）。倍率を変えても、同じところが同じ点に来るようにする
  const lx = (at.x - geo.boxLeft - zoom.tx) / s;
  const ly = (at.y - geo.boxTop - zoom.ty) / s;
  return clampZoom(
    {
      scale: next,
      tx: at.x - geo.boxLeft - lx * s2,
      ty: at.y - geo.boxTop - ly * s2,
    },
    geo,
  );
}

/** 写真を、画面の上で dx・dy（px）だけ動かす */
export function panBy(
  zoom: PhotoZoom,
  dx: number,
  dy: number,
  geo: ZoomGeometry,
): PhotoZoom {
  return clampZoom(
    { scale: zoom.scale, tx: zoom.tx + dx, ty: zoom.ty + dy },
    geo,
  );
}
