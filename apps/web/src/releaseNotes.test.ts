import { describe, expect, it } from "vitest";
import { checkVisit, compareVersions } from "./releaseNotes";

describe("compareVersions", () => {
  it("数字の大きさで比べる", () => {
    expect(compareVersions("1.1", "1.0")).toBeGreaterThan(0);
    expect(compareVersions("1.10", "1.9")).toBeGreaterThan(0);
    expect(compareVersions("2.0", "1.9")).toBeGreaterThan(0);
    expect(compareVersions("1.0", "1.1")).toBeLessThan(0);
  });

  it("桁が足りないところは 0 とみなす", () => {
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.1", "1.0")).toBeGreaterThan(0);
  });
});

describe("checkVisit", () => {
  const base = {
    version: "1.2",
    hasNotes: true,
    seen: "1.1",
    usedBefore: true,
  };

  it("バージョンが上がっていれば出す（何回ぶんか上がっていても同じ）", () => {
    expect(checkVisit(base)).toEqual({ show: true, markSeen: false });
    expect(checkVisit({ ...base, seen: "1.0" }).show).toBe(true);
  });

  it("同じバージョン（ビルド番号だけが違うときも）と、前のバージョンに戻したときは出さない", () => {
    for (const seen of ["1.2", "1.3"]) {
      expect(checkVisit({ ...base, seen })).toEqual({
        show: false,
        markSeen: false,
      });
    }
  });

  it("初めて使う人には出さず、いまのバージョンを見たことにする", () => {
    expect(checkVisit({ ...base, seen: null, usedBefore: false })).toEqual({
      show: false,
      markSeen: true,
    });
  });

  it("この仕組みがないころから使っている人は、1.0 から上がっていれば出す", () => {
    expect(checkVisit({ ...base, seen: null }).show).toBe(true);
    expect(checkVisit({ ...base, version: "1.0", seen: null })).toEqual({
      show: false,
      markSeen: true,
    });
  });

  it("変更内容がまだなければ、出さず、見たことにもしない", () => {
    expect(checkVisit({ ...base, hasNotes: false })).toEqual({
      show: false,
      markSeen: false,
    });
  });

  it("保存した値が壊れていたら、残っていないのと同じに扱う", () => {
    expect(checkVisit({ ...base, seen: "abc" }).show).toBe(true);
  });
});
