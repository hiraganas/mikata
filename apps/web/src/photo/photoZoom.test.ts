import { describe, expect, it } from "vitest";
import {
  baseScale,
  clampZoom,
  NO_ZOOM,
  panBy,
  ZOOM_MAX,
  type ZoomGeometry,
  zoomAround,
} from "./photoZoom";

/** 400 × 300 の枠に、400 × 300 の写真がぴったり入っている */
const geo: ZoomGeometry = {
  frameW: 400,
  frameH: 300,
  boxLeft: 0,
  boxTop: 0,
  content: { left: 0, top: 0, right: 400, bottom: 300 },
  bottomMargin: 0,
  fit: false,
};

describe("zoomAround", () => {
  it("指した点を動かさずに拡大する", () => {
    const z = zoomAround(NO_ZOOM, 2, { x: 100, y: 200 }, geo);
    expect(z).toEqual({ scale: 2, tx: -100, ty: -200 });
  });

  it("倍率は ZOOM_MAX までにする", () => {
    expect(zoomAround(NO_ZOOM, 10, { x: 200, y: 150 }, geo).scale).toBe(
      ZOOM_MAX,
    );
  });

  it("1 倍以下（1 にごく近いときも）は、拡大していない状態に戻す", () => {
    const z = zoomAround(NO_ZOOM, 3, { x: 350, y: 20 }, geo);
    expect(zoomAround(z, 0.5, { x: 200, y: 150 }, geo)).toEqual(NO_ZOOM);
    expect(zoomAround(z, 1.005, { x: 200, y: 150 }, geo)).toEqual(NO_ZOOM);
  });

  it("写真の端を指して拡大しても、すき間が見えないように収める", () => {
    const z = zoomAround(NO_ZOOM, 2, { x: 0, y: 300 }, geo);
    expect(z).toEqual({ scale: 2, tx: 0, ty: -300 });
  });
});

describe("panBy", () => {
  it("拡大していないときは動かさない", () => {
    expect(panBy(NO_ZOOM, 30, -30, geo)).toEqual(NO_ZOOM);
  });

  it("拡大しているときは動かし、写真の端より外には動かさない", () => {
    const z = zoomAround(NO_ZOOM, 2, { x: 200, y: 150 }, geo);
    expect(panBy(z, 50, -20, geo)).toEqual({ scale: 2, tx: -150, ty: -170 });
    expect(panBy(z, 999, -999, geo)).toEqual({ scale: 2, tx: 0, ty: -300 });
  });

  it("写真が枠より細いときは、拡大しても枠より細いあいだは真ん中に置く", () => {
    // 200 × 300 の写真が、400 × 300 の枠の真ん中にある
    const narrow = {
      ...geo,
      boxLeft: 100,
      content: { left: 0, top: 0, right: 200, bottom: 300 },
    };
    const z = zoomAround(NO_ZOOM, 1.5, { x: 200, y: 150 }, narrow);
    // 幅は 300px で、枠（400px）に収まるので、真ん中: (400 - 300) / 2 - 100 = -50
    expect(z.tx).toBeCloseTo(-50);
  });
});

describe("中身を広げる（虫眼鏡の絵・虫眼鏡を置くための余白）", () => {
  it("中身の下のぶんと、bottomMargin まで動かせる", () => {
    const g = {
      ...geo,
      content: { left: -20, top: 0, right: 400, bottom: 340 },
      bottomMargin: 50,
    };
    const z = zoomAround(NO_ZOOM, 2, { x: 200, y: 150 }, g);
    // 下: 300 - 340 * 2 - 50 = -430。左: 20 * 2 = 40
    expect(panBy(z, 0, -999, g).ty).toBeCloseTo(-430);
    expect(panBy(z, 999, 0, g).tx).toBeCloseTo(40);
  });

  it("fit なら、拡大していないときに、中身が全部枠に収まるよう小さくし、真ん中に置く", () => {
    // 虫眼鏡の絵が、写真の下に 60px はみ出している
    const g = {
      ...geo,
      content: { left: 0, top: 0, right: 400, bottom: 360 },
      fit: true,
    };
    const base = baseScale(g);
    expect(base).toBeCloseTo(300 / 360);
    const z = clampZoom(NO_ZOOM, g);
    // 高さはぴったり（上の端に置く）。幅は 400 * base で、枠の真ん中
    expect(z.ty).toBeCloseTo(0);
    expect(z.tx).toBeCloseTo((400 - 400 * base) / 2);
  });

  it("fit でも、はみ出していなければ、小さくしない", () => {
    expect(baseScale({ ...geo, fit: true })).toBe(1);
    expect(clampZoom(NO_ZOOM, { ...geo, fit: true })).toEqual(NO_ZOOM);
  });
});
