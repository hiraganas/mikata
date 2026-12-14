import { describe, expect, it } from "vitest";
import {
  activityCheckTime,
  cleanupTime,
  disconnectLeaveTime,
  earliest,
  roomPhotoPrefix,
} from "./cleanup";
import { newPhotoKey } from "./photo";
import {
  DISCONNECT_LEAVE_DELAY_MS,
  DISCORD_LEAVE_CHECK_DELAYS_MS,
  DISCORD_LEAVE_CHECK_INTERVAL_MS,
  EMPTY_LOBBY_CLEANUP_DELAY_MS,
  EMPTY_ROOM_CLEANUP_DELAY_MS,
  RESULT_CLEANUP_DELAY_MS,
} from "./roomConfig";

describe("cleanupTime", () => {
  it("どちらの条件もなければ片付けない", () => {
    expect(cleanupTime("result", null, null)).toBeNull();
  });

  it("result になってから決めた時間がたったら片付ける", () => {
    expect(cleanupTime("result", 1000, null)).toBe(
      1000 + RESULT_CLEANUP_DELAY_MS,
    );
  });

  it("全員の接続が切れてから決めた時間がたったら片付ける", () => {
    expect(cleanupTime("result", null, 1000)).toBe(
      1000 + EMPTY_ROOM_CLEANUP_DELAY_MS,
    );
  });

  it("両方あれば近いほうにする", () => {
    expect(cleanupTime("result", 1000, 1000)).toBe(
      1000 + Math.min(RESULT_CLEANUP_DELAY_MS, EMPTY_ROOM_CLEANUP_DELAY_MS),
    );
    const resultAt = 0;
    const emptySince = RESULT_CLEANUP_DELAY_MS; // result から 1 時間後に全員が切れた
    expect(cleanupTime("result", resultAt, emptySince)).toBe(
      RESULT_CLEANUP_DELAY_MS,
    );
  });
});

describe("cleanupTime: 待機中", () => {
  it("全員の接続が切れてから片付けるまでの時間が、ゲームの途中より短い", () => {
    expect(cleanupTime("lobby", null, 1000)).toBe(
      1000 + EMPTY_LOBBY_CLEANUP_DELAY_MS,
    );
    expect(cleanupTime("posting", null, 1000)).toBe(
      1000 + EMPTY_ROOM_CLEANUP_DELAY_MS,
    );
  });
});

describe("disconnectLeaveTime", () => {
  it("待機とふりかえりでは、接続が切れてから決めた時間がたったら退出したことにする", () => {
    for (const phase of ["lobby", "result"] as const) {
      expect(disconnectLeaveTime(phase, 1000, null)).toBe(
        1000 + DISCONNECT_LEAVE_DELAY_MS,
      );
    }
  });

  it("ゲームの途中では、退出したことにしない（戻ってくるのを待つ）", () => {
    for (const phase of ["posting", "commenting", "reveal"] as const) {
      expect(disconnectLeaveTime(phase, 1000, null)).toBeNull();
    }
  });

  it("全員つながっていれば、予定はない", () => {
    expect(disconnectLeaveTime("lobby", null, null)).toBeNull();
    expect(disconnectLeaveTime("result", null, null)).toBeNull();
  });

  it("誰もつながっていないとき、待機中は退出にせず、ふりかえりでは退出したことにする", () => {
    expect(disconnectLeaveTime("lobby", 1000, 1000)).toBeNull();
    expect(disconnectLeaveTime("result", 1000, 1000)).toBe(
      1000 + DISCONNECT_LEAVE_DELAY_MS,
    );
  });
});

describe("activityCheckTime", () => {
  it("接続が切れてから、決めた時間ごとに聞く", () => {
    const [first, second, third] = DISCORD_LEAVE_CHECK_DELAYS_MS.map(
      (d) => 1000 + d,
    ) as [number, number, number];
    expect(activityCheckTime(1000, null)).toBe(first);
    expect(activityCheckTime(1000, first)).toBe(second);
    expect(activityCheckTime(1000, second + 10)).toBe(third);
  });

  it("はじめの何度かを聞き終えたら、同じ間隔で聞き続ける", () => {
    const checkedAt = 1000 + 60_000;
    expect(activityCheckTime(1000, checkedAt)).toBe(
      checkedAt + DISCORD_LEAVE_CHECK_INTERVAL_MS,
    );
  });

  it("前に聞いたあとで接続が切れた人は、はじめから数える", () => {
    expect(activityCheckTime(100_000, 50_000)).toBe(
      100_000 + (DISCORD_LEAVE_CHECK_DELAYS_MS[0] ?? 0),
    );
  });
});

describe("earliest", () => {
  it("null を除いていちばん早い時刻を返す", () => {
    expect(earliest(null, 30, 10, null)).toBe(10);
    expect(earliest(null, null)).toBeNull();
    expect(earliest()).toBeNull();
  });
});

describe("roomPhotoPrefix", () => {
  it("部屋の写真のキーは、その部屋の頭で始まり、ほかの部屋の頭では始まらない", () => {
    const key = newPhotoKey("abc");
    expect(key.startsWith(roomPhotoPrefix("abc"))).toBe(true);
    expect(key.startsWith(roomPhotoPrefix("ab"))).toBe(false);
  });
});
