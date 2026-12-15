import { describe, expect, it } from "vitest";
import { cardColumns, cardDateText } from "./cardLayout";

describe("cardColumns", () => {
  it("枚数に合わせて、横に並べる数を決める", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(cardColumns)).toEqual([
      1, 2, 2, 2, 3, 3, 4, 4,
    ]);
  });
});

describe("cardDateText", () => {
  it("年.月.日 時:分 にする", () => {
    expect(cardDateText(new Date(2026, 11, 14, 15, 12))).toBe(
      "2026.12.14 15:12",
    );
  });

  it("1 桁の月・日・時・分は、0 を付けて 2 桁にする", () => {
    expect(cardDateText(new Date(2027, 0, 2, 9, 5))).toBe("2027.01.02 09:05");
  });
});
