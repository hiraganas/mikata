import type { PostId } from "@repo/shared";
import {
  type DragEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { MAGNIFIER_BASE_SIZE } from "./magnifierArt";
import {
  baseScale,
  clampZoom,
  type Extent,
  NO_ZOOM,
  type PhotoZoom,
  panBy,
  ZOOM_BUTTON_STEP,
  type ZoomGeometry,
  zoomAround,
} from "./photoZoom";

// 写真の枠の中での拡大の、操作の受け付け（RoomPhoto.tsx で使う）。計算は photoZoom.ts。
// - スマホ: 2 本指でピンチして拡大・移動する。拡大しているときは、1 本指でも動かせる
//   （虫眼鏡を置いているとき（picking）は、1 本指は虫眼鏡を置くのに使うので、動かすのは 2 本指だけ）
// - PC: ＋・−のボタンと、写真の上のホイール（トラックパッドのピンチは、ブラウザが Ctrl+ホイールとして送る）で拡大・縮小する。
//   拡大しているときは、マウスのドラッグで動かす。虫眼鏡を置いているとき（picking）は、ドラッグせずに離したら（クリック）、
//   その場所に置く（onTap）。拡大していないときは、これまでどおり、押したらすぐ置く（RoomPhoto.tsx）
// - 虫眼鏡を置いているときに拡大したら、写真の端より外にも少し動かせる（reach）。レンズを写真の端まで届かせるため
// - 共有（fitMagnifiers）では、写真からはみ出した虫眼鏡の絵まで中身に入れ、拡大していないときは全部が枠に収まるようにする。
//   拡大しても、虫眼鏡の絵の端より外には動かさない
// 拡大は自分の画面だけで、サーバーにもほかの人の画面にも送らない

/** ホイールの 1px あたり、倍率をどれだけ変えるか（仮の値）。マウスのホイールの 1 目盛り（100px くらい）で 1.2 倍ほど */
const WHEEL_ZOOM_RATE = 0.002;

/**
 * Ctrl+ホイール（トラックパッドのピンチ）の 1px あたりの倍率の変え方（仮の値）。
 * ピンチは 1 回に送ってくる量が小さいので、ふつうのホイールより大きくする
 */
const PINCH_ZOOM_RATE = 0.01;

/**
 * 虫眼鏡を置いているときに拡大したら、写真の下に、reach に足して空けてよいすき間（画面の px。仮の値）。
 * 柄の先を写真の下の端ぴったりに合わせなくても、レンズを下の端に置けるようにするため
 * （レンズが写真より下に出るところでは、置く場所は写真の下の端にそろえる。RoomPhoto.tsx の pointIn）
 */
const PICK_BOTTOM_MARGIN = 50;

/** マウスを押してから離すまでに、これ（px）より動かなければ、ドラッグではなくクリックとする */
const TAP_SLOP = 4;

type Options = {
  /** 写真の枠（.room-photo） */
  frameRef: RefObject<HTMLDivElement | null>;
  /** 写真の絵と同じ大きさの箱（.room-photo-box）。拡大するのはこの箱 */
  boxRef: RefObject<HTMLDivElement | null>;
  /** 写真が変わったら、拡大を戻す */
  postId: PostId;
  /** 写真を読み込めたか。読み込めるまでは、測らない */
  loaded: boolean;
  /** false なら、拡大を受け付けない（写真を読み込めていても。fitMagnifiers で絵を枠に収めるのは、拡大できなくても行う） */
  enabled: boolean;
  /** 虫眼鏡を置いているか。置いているときは、1 本指では動かさない（マウスのドラッグでは動かす） */
  picking: boolean;
  /** 拡大しているときに、虫眼鏡を置いているあいだ、マウスでドラッグせずに離したら（クリック）呼ぶ */
  onTap?: (clientX: number, clientY: number) => void;
  /** 2 本目の指が触れて、ピンチになったときに呼ぶ（1 本目の指で動かした虫眼鏡を、押す前の場所に戻すため） */
  onPinchStart?: () => void;
  /**
   * 虫眼鏡を置いているときに拡大したら、写真の端より外に動かしてよい量（虫眼鏡の基準の大きさのときの px。
   * magnifierArt.ts の MAGNIFIER_ZOOM_REACH。柄の先からレンズの真ん中までのずれ）。ずれの向きの反対側にすき間を空ける
   */
  reach?: Point;
  /**
   * true なら、写真からはみ出した虫眼鏡の絵（.magnifier）まで中身に入れる。拡大していないときは、全部が枠に収まるよう、
   * 必要なら写真を小さくする。拡大しても、虫眼鏡の絵の端より外には動かさない（共有の写真）
   */
  fitMagnifiers?: boolean;
};

type Point = { x: number; y: number };

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point) => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});
/** i 本目の指の場所 */
const touchPoint = (touches: TouchList, i: number): Point => {
  const t = touches.item(i);
  return t ? { x: t.clientX, y: t.clientY } : { x: 0, y: 0 };
};

/**
 * 要素の、箱の左上を 0 にした範囲（動かす前の箱の px）。
 * 箱は拡大・縮小のあいだ transform でゆっくり動くので、画面の上の位置（getBoundingClientRect）ではなく、
 * offsetLeft などと、要素の自分の transform の translate（虫眼鏡は、レンズの真ん中を合わせるためにずらしている）から出す
 */
function layoutExtent(el: HTMLElement, box: HTMLElement): Extent {
  let left = 0;
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== box) {
    const m = new DOMMatrixReadOnly(getComputedStyle(node).transform);
    left += node.offsetLeft + m.e;
    top += node.offsetTop + m.f;
    node = node.offsetParent as HTMLElement | null;
  }
  return {
    left,
    top,
    right: left + el.offsetWidth,
    bottom: top + el.offsetHeight,
  };
}

type State = {
  postId: PostId;
  zoom: PhotoZoom;
  /** 拡大していないときの倍率（photoZoom.ts の baseScale）。描いたときの値 */
  base: number;
  /** ボタンで変えたときと、虫眼鏡が増えて base が変わったときだけ、ゆっくり動かす（指・ホイールでは、すぐについてくる） */
  animate: boolean;
};

export function usePhotoZoom({
  frameRef,
  boxRef,
  postId,
  loaded,
  enabled,
  picking,
  onPinchStart,
  onTap,
  reach,
  fitMagnifiers = false,
}: Options) {
  // 写真ごとに持ち、写真が変わったら拡大していない状態から始める
  const [state, setState] = useState<State>({
    postId,
    zoom: NO_ZOOM,
    base: 1,
    animate: false,
  });
  const current = state.postId === postId && loaded;
  const zoom = current ? state.zoom : NO_ZOOM;
  const base = current ? state.base : 1;
  const animate = current && state.animate;

  // 指・ホイールの受け付けは、描き直しを待たずに続けて届くので、いまの値を ref にも持つ
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const baseRef = useRef(base);
  baseRef.current = base;
  const pickingRef = useRef(picking);
  pickingRef.current = picking;
  const onPinchStartRef = useRef(onPinchStart);
  onPinchStartRef.current = onPinchStart;
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  const reachRef = useRef(reach);
  reachRef.current = reach;
  const fitRef = useRef(fitMagnifiers);
  fitRef.current = fitMagnifiers;
  /** ピンチしているあいだは true。虫眼鏡を置く操作（RoomPhoto.tsx）は、このあいだ止める */
  const pinchingRef = useRef(false);

  const apply = useCallback(
    (next: PhotoZoom, nextBase: number, animate = false) => {
      zoomRef.current = next;
      baseRef.current = nextBase;
      setState({ postId, zoom: next, base: nextBase, animate });
    },
    [postId],
  );

  /**
   * いまの枠・箱・中身の大きさを測る。zoomed は、拡大したあとの形で測るか（虫眼鏡を置くための余白は、拡大したときだけ足す）。
   * transform は offsetLeft・offsetWidth に効かないので、箱の位置と大きさは、動かす前のものになる（枠は position: relative）
   */
  const geometry = useCallback(
    (zoomed: boolean): ZoomGeometry | null => {
      const frame = frameRef.current;
      const box = boxRef.current;
      if (!frame || !box || box.offsetWidth === 0 || box.offsetHeight === 0) {
        return null;
      }
      const w = box.offsetWidth;
      const h = box.offsetHeight;
      const content: Extent = { left: 0, top: 0, right: w, bottom: h };
      let bottomMargin = 0;
      const r = reachRef.current;
      if (pickingRef.current && zoomed && r) {
        // 虫眼鏡は写真の大きさに合わせて大きさを変えるので（Magnifier.css の --magnifier-px）、ずれも写真の大きさで換算する
        const unit = (w + h) / MAGNIFIER_BASE_SIZE;
        if (r.x > 0) content.left -= r.x * unit;
        else content.right -= r.x * unit;
        if (r.y < 0) content.bottom -= r.y * unit;
        else content.top -= r.y * unit;
        bottomMargin = PICK_BOTTOM_MARGIN;
      }
      if (fitRef.current) {
        // 虫眼鏡の絵（と、柄の先の Discord のアイコン）が写真からはみ出したところも、中身に入れる
        for (const m of box.querySelectorAll<HTMLElement>(
          ".magnifier, .magnifier-avatar",
        )) {
          const e = layoutExtent(m, box);
          content.left = Math.min(content.left, e.left);
          content.top = Math.min(content.top, e.top);
          content.right = Math.max(content.right, e.right);
          content.bottom = Math.max(content.bottom, e.bottom);
        }
      }
      return {
        frameW: frame.clientWidth,
        frameH: frame.clientHeight,
        boxLeft: box.offsetLeft,
        boxTop: box.offsetTop,
        content,
        bottomMargin,
        fit: fitRef.current,
      };
    },
    [frameRef, boxRef],
  );

  /** 画面の 1 点を、枠の左上を 0 にした px にする */
  const toFrame = useCallback(
    (p: Point): Point | null => {
      const frame = frameRef.current;
      if (!frame) return null;
      const r = frame.getBoundingClientRect();
      return {
        x: p.x - r.left - frame.clientLeft,
        y: p.y - r.top - frame.clientTop,
      };
    },
    [frameRef],
  );

  /** 使う人の倍率を scale にする（at は画面の点。その点を動かさない） */
  const zoomTo = useCallback(
    (scale: number, at: Point, animate = false) => {
      const geo = geometry(scale > 1.01);
      const p = toFrame(at);
      if (!geo || !p) return;
      apply(
        zoomAround(zoomRef.current, scale, p, geo),
        baseScale(geo),
        animate,
      );
    },
    [apply, geometry, toFrame],
  );

  /** 画面の上で dx・dy（px）だけ動かす */
  const panPx = useCallback(
    (dx: number, dy: number) => {
      const z = zoomRef.current;
      const geo = geometry(z.scale > 1);
      if (!geo) return;
      apply(panBy(z, dx, dy, geo), baseScale(geo));
    },
    [apply, geometry],
  );

  // 描いたあと、枠の大きさ・虫眼鏡の絵・虫眼鏡を置いているかが変わっていたら、中身に合わせて収め直す
  // （共有で、はじめに虫眼鏡の絵まで枠に収めるのも、これで行う）。画面に出る前に直すので、ちらつかない
  // 枠の大きさが変わったら、描き直して測り直す
  const [, onResize] = useReducer((n: number) => n + 1, 0);
  const measuredFor = useRef<PostId | null>(null);
  // 描くたびに測る（虫眼鏡の絵は子の要素なので、依存に書けない）
  useLayoutEffect(() => {
    if (!loaded) return;
    const z = zoomRef.current;
    const geo = geometry(z.scale > 1);
    if (!geo) return;
    const nextBase = baseScale(geo);
    const next = clampZoom(z, geo);
    if (
      Math.abs(nextBase - baseRef.current) > 0.001 ||
      Math.abs(next.tx - z.tx) > 0.5 ||
      Math.abs(next.ty - z.ty) > 0.5
    ) {
      // 写真を出してはじめて測ったときは、動かさずにそのまま出す（はじめから小さく出す）
      const first = measuredFor.current !== postId;
      apply(next, nextBase, !first);
    }
    measuredFor.current = postId;
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !loaded) return;
    const observer = new ResizeObserver(() => onResize());
    observer.observe(frame);
    return () => observer.disconnect();
  }, [frameRef, loaded]);

  // 指（タッチ）。preventDefault で画面のスクロールと拡大を止めたいので、passive でない listener を付ける
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !enabled) return;
    let last: { mid: Point; dist: number } | null = null;
    let panFrom: Point | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        const a = touchPoint(e.touches, 0);
        const b = touchPoint(e.touches, 1);
        if (!pinchingRef.current) {
          pinchingRef.current = true;
          onPinchStartRef.current?.();
        }
        last = { mid: middle(a, b), dist: distance(a, b) };
        panFrom = null;
        e.preventDefault();
      } else if (zoomRef.current.scale > 1 && !pickingRef.current) {
        panFrom = touchPoint(e.touches, 0);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (pinchingRef.current && last && e.touches.length >= 2) {
        const a = touchPoint(e.touches, 0);
        const b = touchPoint(e.touches, 1);
        const mid = middle(a, b);
        const dist = distance(a, b);
        // 2 本指のまん中を動かさずに拡大し、まん中が動いたぶんだけ写真も動かす
        if (last.dist > 0) {
          zoomTo((zoomRef.current.scale * dist) / last.dist, last.mid);
        }
        panPx(mid.x - last.mid.x, mid.y - last.mid.y);
        last = { mid, dist };
        if (e.cancelable) e.preventDefault();
      } else if (panFrom && e.touches.length === 1) {
        const p = touchPoint(e.touches, 0);
        panPx(p.x - panFrom.x, p.y - panFrom.y);
        panFrom = p;
        if (e.cancelable) e.preventDefault();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        // 指を全部離したら、ピンチを終える（1 本だけ離したときは、残りの指で続けて虫眼鏡を置かないよう、ピンチのままにする）
        pinchingRef.current = false;
        last = null;
        panFrom = null;
      } else if (pinchingRef.current && e.touches.length === 1) {
        last = null;
      }
    };

    frame.addEventListener("touchstart", onTouchStart, { passive: false });
    frame.addEventListener("touchmove", onTouchMove, { passive: false });
    frame.addEventListener("touchend", onTouchEnd);
    frame.addEventListener("touchcancel", onTouchEnd);
    return () => {
      frame.removeEventListener("touchstart", onTouchStart);
      frame.removeEventListener("touchmove", onTouchMove);
      frame.removeEventListener("touchend", onTouchEnd);
      frame.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [frameRef, enabled, zoomTo, panPx]);

  // ホイール。写真の上では、カーソルの場所を動かさずに拡大・縮小する（画面はスクロールさせない。写真の外ならスクロールする）
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      // 行・ページ単位で送ってくるブラウザもあるので、px にそろえる
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? frame.clientHeight : 1;
      const rate = e.ctrlKey ? PINCH_ZOOM_RATE : WHEEL_ZOOM_RATE;
      zoomTo(zoomRef.current.scale * Math.exp(-e.deltaY * unit * rate), {
        x: e.clientX,
        y: e.clientY,
      });
      e.preventDefault();
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, [frameRef, enabled, zoomTo]);

  // 拡大しているときに、マウスのドラッグで動かす。虫眼鏡を置いているときも同じで、
  // ドラッグせずに離したら（クリック）、虫眼鏡を置く（onTap）。
  // 指は上の touch で受け付けるので、ここではマウスとペンだけを見る
  const dragFrom = useRef<Point | null>(null);
  /** 押した場所と、そこからドラッグしたか */
  const press = useRef<{ start: Point; moved: boolean } | null>(null);
  const pointerHandlers = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (
        e.pointerType === "touch" ||
        e.button !== 0 ||
        zoomRef.current.scale === 1 ||
        // ＋・−のボタンを押したときは動かさない
        (e.target as HTMLElement).closest(".room-photo-zoom")
      ) {
        return;
      }
      // ブラウザが文字の選択や画像のドラッグ（写真の残像をつかむ）を始めないようにする
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragFrom.current = { x: e.clientX, y: e.clientY };
      press.current = { start: { x: e.clientX, y: e.clientY }, moved: false };
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const from = dragFrom.current;
      if (!from || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      panPx(e.clientX - from.x, e.clientY - from.y);
      dragFrom.current = { x: e.clientX, y: e.clientY };
      const p = press.current;
      if (p && distance(p.start, dragFrom.current) > TAP_SLOP) p.moved = true;
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const p = press.current;
      dragFrom.current = null;
      press.current = null;
      if (p && !p.moved && pickingRef.current) {
        onTapRef.current?.(e.clientX, e.clientY);
      }
    },
    onPointerCancel: () => {
      dragFrom.current = null;
      press.current = null;
    },
    // 写真や選んだところを、ブラウザのドラッグ＆ドロップでつかめないようにする（拡大していないときも）
    onDragStart: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
    },
  };

  /** ＋・−のボタン。枠の真ん中を動かさずに、倍率を step 倍にする */
  const zoomStep = (step: number) => {
    const frame = frameRef.current;
    if (!frame) return;
    const r = frame.getBoundingClientRect();
    zoomTo(
      zoomRef.current.scale * step,
      { x: r.left + r.width / 2, y: r.top + r.height / 2 },
      true,
    );
  };

  return {
    zoom,
    /** 箱に掛ける倍率（拡大していないときの倍率 × 使う人が拡大した倍率） */
    scale: base * zoom.scale,
    animate,
    pinchingRef,
    pointerHandlers,
    zoomIn: () => zoomStep(ZOOM_BUTTON_STEP),
    zoomOut: () => zoomStep(1 / ZOOM_BUTTON_STEP),
  };
}
