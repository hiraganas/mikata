import type { Phase } from "@repo/shared";
import { leavesOnDisconnect } from "./game";
import {
  DISCONNECT_LEAVE_DELAY_MS,
  DISCORD_LEAVE_CHECK_DELAYS_MS,
  DISCORD_LEAVE_CHECK_INTERVAL_MS,
  EMPTY_LOBBY_CLEANUP_DELAY_MS,
  EMPTY_ROOM_CLEANUP_DELAY_MS,
  RESULT_CLEANUP_DELAY_MS,
} from "./roomConfig";

// 部屋の後片付けの時刻を決める関数（apps/worker/CLAUDE.md の「後片付け」）。部屋の Durable Object（room.ts）から使う。
// SQLite や Alarm に触らず、入力と出力だけで確かめられるようにしている

/**
 * 部屋を片付ける時刻（UNIX 時間のミリ秒）。片付ける予定がなければ null。
 * resultAt は result になった時刻、emptySince は全員の接続が切れた時刻（だれかがつながっていれば null）。
 * どちらかの条件を満たしたら片付けるので、近いほうの時刻にする。待機中は、全員の接続が切れてから待つ時間を短くする
 */
export function cleanupTime(
  phase: Phase,
  resultAt: number | null,
  emptySince: number | null,
): number | null {
  return earliest(
    resultAt === null ? null : resultAt + RESULT_CLEANUP_DELAY_MS,
    emptySince === null
      ? null
      : emptySince +
          (phase === "lobby"
            ? EMPTY_LOBBY_CLEANUP_DELAY_MS
            : EMPTY_ROOM_CLEANUP_DELAY_MS),
  );
}

/**
 * 接続が切れたままの人を、退出したことにする時刻。その予定がなければ null。
 * awaySince は、接続が切れている人のうち、いちばん早く切れた時刻（全員つながっていれば null）。
 * 待機中に誰もつながっていないあいだ（emptySince が null でない）は、退出にしない。1 人で待っているホストが、
 * ほかのアプリで URL を送っているあいだなどに部屋がなくならないようにするため。だれも戻らなければ cleanupTime で片付ける
 */
export function disconnectLeaveTime(
  phase: Phase,
  awaySince: number | null,
  emptySince: number | null,
): number | null {
  if (awaySince === null || !leavesOnDisconnect(phase)) return null;
  if (phase === "lobby" && emptySince !== null) return null;
  return awaySince + DISCONNECT_LEAVE_DELAY_MS;
}

/**
 * Discord の部屋で、接続が切れた人がまだアクティビティを開いているかを、次に Discord に聞く時刻。
 * awaySince はその人の接続が切れた時刻、checkedAt は最後に聞いた時刻（部屋ごと。まだ聞いていなければ null）
 */
export function activityCheckTime(
  awaySince: number,
  checkedAt: number | null,
): number {
  const last = checkedAt ?? 0;
  const next = DISCORD_LEAVE_CHECK_DELAYS_MS.map((d) => awaySince + d).find(
    (at) => at > last,
  );
  return next ?? last + DISCORD_LEAVE_CHECK_INTERVAL_MS;
}

/** null を除いた中で、いちばん早い時刻。どれも null なら null */
export function earliest(...times: (number | null)[]): number | null {
  const set = times.filter((t): t is number => t !== null);
  return set.length === 0 ? null : Math.min(...set);
}

/** 部屋の写真を置く R2 のキーの頭（photo.ts の newPhotoKey と合わせる） */
export function roomPhotoPrefix(roomObjectId: string): string {
  return `rooms/${roomObjectId}/`;
}
