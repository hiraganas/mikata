import {
  AVATAR_COUNT,
  MODE_PROMPTS,
  type Mode,
  PHASE_INTRO_MS,
  type Phase,
  type PlayerId,
  PROMPT_INTRO_MS,
  type PromptStyle,
} from "@repo/shared";
import {
  COMMENTING_TIME_LIMIT_PER_PHOTO_MS,
  POSTING_TIME_LIMIT_MS,
} from "./roomConfig";
import type { RevealProgress } from "./roomState";

// ゲームの進め方の決まり（CLAUDE.md の「フェーズの進め方」）。部屋の Durable Object（room.ts）から使う。
// SQLite や WebSocket に触らず、入力と出力だけで確かめられるようにしている

/** posting と commenting に制限時間があるか。アイデアハックだけ、制限時間を設けない */
export function hasTimeLimit(mode: Mode): boolean {
  return mode !== "ideahack";
}

/**
 * 写真を出すのがホスト 1 人だけのモードか。アイデアハックでは、ホストの写真 1 枚に、ホストも含めた全員でコメントする
 * （CLAUDE.md の「ホスト・人数・名前・モード」）
 */
export function isSinglePhotoMode(mode: Mode): boolean {
  return mode === "ideahack";
}

/** posting で、写真を送ってよいか。写真 1 枚のモードでは、ホストだけが送れる */
export function canUploadPhoto(mode: Mode, isHost: boolean): boolean {
  return !isSinglePhotoMode(mode) || isHost;
}

/**
 * posting で、写真を出す人（終えるのを待つ人）。ふつうは全員。写真 1 枚のモードでは、ホストだけ
 * （ゲームの途中でホストが変わったら、新しいホストが写真を出す。room.ts の dropNonHostPosts）
 */
export function postingPlayerIds(
  mode: Mode,
  players: readonly { id: PlayerId; isHost: boolean }[],
): PlayerId[] {
  return players
    .filter((p) => !isSinglePhotoMode(mode) || p.isHost)
    .map((p) => p.id);
}

/**
 * posting の制限時間が切れる時刻。制限時間がなければ null。
 * 画面でお題の演出を出すとき（withIntro。#151）は、演出のあいだは写真を選べないので、そのぶん延ばす
 */
export function postingDeadline(
  mode: Mode,
  now: number,
  withIntro: boolean,
): number | null {
  if (!hasTimeLimit(mode)) return null;
  return now + POSTING_TIME_LIMIT_MS + (withIntro ? PROMPT_INTRO_MS : 0);
}

/**
 * posting・commenting で、参加者が全員（切断中の人も含む）終えたか。全員が終えたら、制限時間を待たずに進む。
 * 抜けた人は参加者に入らないので、待たない（#149）。参加者がいなければ（全員が抜けたら）進めず、後片付けを待つ
 */
export function everyoneDone(
  playerIds: readonly PlayerId[],
  doneIds: ReadonlySet<PlayerId>,
): boolean {
  return playerIds.length > 0 && playerIds.every((id) => doneIds.has(id));
}

/**
 * ゲームの途中で抜けた人の、写真・撮った理由・コメントを残すか（#149）。
 * ひっくり返し・結果では、もう全員に見えているので残す。投稿・コメントのあいだは消す（その人の写真へのほかの人のコメントも消す）
 */
export function keepsLeaverContributions(phase: Phase): boolean {
  return phase === "reveal" || phase === "result";
}

/**
 * 接続が切れたままの人を、退出したことにするフェーズか。待機とふりかえりだけ（その人の番を待つものがなく、
 * いない人が残っていると、人数や「もう一度」が分かりにくいため）。ほかのフェーズでは「切断中」にして、戻ってくるのを待つ
 */
export function leavesOnDisconnect(phase: Phase): boolean {
  return phase === "lobby" || phase === "result";
}

/**
 * ゲームの途中の退出のあとで、部屋をすぐに片付けるか。つながっている参加者が 1 人もいなくなったら片付ける
 * （切断中の人が残っていても）。待機中の退出は、いままでどおり、全員の接続が切れてから時間がたったら片付ける
 */
export function closesAfterLeave(
  phase: Phase,
  connectedPlayers: number,
): boolean {
  return phase !== "lobby" && connectedPlayers === 0;
}

/**
 * ゲームの途中の退出のあとで、1 人だけ残ったので、ゲームを終えて部屋を閉じるか。
 * 投稿・コメント・ひっくり返しのあいだだけ（1 人ではゲームを続けられないため）。結果はもう終わっているので、そのまま見られる。
 * remainingPlayers は、退出していない参加者の数（切断中の人も数える。戻ってくることがあるため）
 */
export function endsAfterLeave(
  phase: Phase,
  remainingPlayers: number,
): boolean {
  return (
    (phase === "posting" || phase === "commenting" || phase === "reveal") &&
    remainingPlayers === 1
  );
}

/**
 * ゲームに出す写真を投稿した人が抜けたら、ゲームを中断して待機に戻すか。写真 1 枚のモードの、投稿・コメントのあいだだけ
 * （その 1 枚が消えて、コメントする写真がなくなるため。共有・ふりかえりでは、写真を残すので続けられる）
 */
export function abortsAfterPosterLeaves(mode: Mode, phase: Phase): boolean {
  return (
    isSinglePhotoMode(mode) && (phase === "posting" || phase === "commenting")
  );
}

/**
 * commenting で、playerId の人が authorId の人の写真にコメントするか。
 * ふつうは自分の写真にはコメントしない。写真 1 枚のモードでは、撮った人（ホスト）も自分の写真にコメントする
 */
export function commentsOnPhoto(
  mode: Mode,
  authorId: PlayerId,
  playerId: PlayerId,
): boolean {
  return isSinglePhotoMode(mode) || authorId !== playerId;
}

/** commenting で playerId の人がコメントする写真の数（ふつうは自分の写真を除く） */
export function photosToComment(
  mode: Mode,
  posts: readonly { authorId: PlayerId }[],
  playerId: PlayerId,
): number {
  return posts.filter((p) => commentsOnPhoto(mode, p.authorId, playerId))
    .length;
}

/**
 * commenting の制限時間が切れる時刻。制限時間がなければ null。
 * 写真 1 枚あたりの時間に、いちばん多く写真を見る人の枚数をかける
 * 画面で演出（PHASE_INTRO_TIMELINE）を出すあいだはコメントを書けないので、そのぶん延ばす
 * （4 人全員が投稿したら、ほかの 3 人の写真で 3 分。写真を出さなかった人は、全員の写真を見る）
 */
export function commentingDeadline(
  mode: Mode,
  now: number,
  playerIds: readonly PlayerId[],
  posts: readonly { authorId: PlayerId }[],
): number | null {
  if (!hasTimeLimit(mode)) return null;
  const photos = Math.max(
    0,
    ...playerIds.map((id) => photosToComment(mode, posts, id)),
  );
  return now + PHASE_INTRO_MS + photos * COMMENTING_TIME_LIMIT_PER_PHOTO_MS;
}

/**
 * reveal でホストがボタンを押して進めたあとの位置。写真ごとに、本人のコメント（撮った理由）をひっくり返す →
 * みんなのコメントを 1 件ずつ開く → 全員ぶんの虫眼鏡を出して、みんなの「準備OK」を待つ、の順に進む。
 * コメントのない写真は、本人のコメントをひっくり返したら、そのまま「準備OK」を待つ。
 * もう「準備OK」を待っているなら null（次は nextPhotoProgress で次の写真に進む）
 */
export function nextRevealProgress(
  current: RevealProgress,
  totalComments: number,
): RevealProgress | null {
  if (current.awaitingReady) return null;
  if (!current.reasonRevealed) {
    return {
      ...current,
      reasonRevealed: true,
      awaitingReady: totalComments === 0,
    };
  }
  if (current.openedComments < totalComments) {
    return { ...current, openedComments: current.openedComments + 1 };
  }
  return { ...current, awaitingReady: true };
}

/** reveal で、みんなの「準備OK」がそろった（かホストが待たずに進めた）あとの位置（次の写真のはじめ）。最後の写真なら null（result に進む） */
export function nextPhotoProgress(
  current: RevealProgress,
  totalPhotos: number,
): RevealProgress | null {
  if (current.photoIndex + 1 >= totalPhotos) return null;
  return {
    photoIndex: current.photoIndex + 1,
    openedComments: 0,
    reasonRevealed: false,
    awaitingReady: false,
  };
}

/** ばらばらに並べ替えた新しい配列を返す（Fisher–Yates）。random はテストで差し替える */
export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

/**
 * ホストが観戦に移ったときに、次のホストにする人。players は参加した順で、移った人は入れない。
 * 待機画面の一覧でホストの下に並ぶ順に、つながっている人から選ぶ。
 * 誰もつながっていなければ（接続が切れて、退出したことになるのを待っている人だけなら）一番先に入った人、誰もいなければ null
 */
export function nextHost(
  players: readonly { id: PlayerId }[],
  connectedIds: ReadonlySet<PlayerId>,
): PlayerId | null {
  const next = players.find((p) => connectedIds.has(p.id)) ?? players[0];
  return next?.id ?? null;
}

/**
 * 観戦している人のうち、参加者に移す人。参加を希望していて（waitingSince が null でない）、つながっている人を、
 * 希望した順に、空き（vacancies）の数まで選ぶ
 */
export function watchersToPromote<
  T extends { id: PlayerId; waitingSince: number | null },
>(
  watchers: readonly T[],
  connectedIds: ReadonlySet<PlayerId>,
  vacancies: number,
): T[] {
  return watchers
    .filter((w) => w.waitingSince !== null && connectedIds.has(w.id))
    .sort((a, b) => (a.waitingSince ?? 0) - (b.waitingSince ?? 0))
    .slice(0, Math.max(0, vacancies));
}

/** ホスト（部屋を作った人）のアバターの番号。イラストの 01 */
export const HOST_AVATAR = 0;

/** 同じ部屋の人がまだ使っていないアバターの番号（小さい順） */
function freeAvatars(used: readonly number[]): number[] {
  return Array.from({ length: AVATAR_COUNT }, (_, i) => i).filter(
    (i) => !used.includes(i),
  );
}

/**
 * Web 版の部屋で、参加した人のアバターを選ぶ（CLAUDE.md の「ホスト・人数・名前・モード」）。
 * - ホストとして入る人（部屋を作った人）は、必ず HOST_AVATAR（01）
 * - ほかの人は、同じ部屋の人と重ならないよう、HOST_AVATAR 以外のまだ使われていないものからランダムに選ぶ。
 *   HOST_AVATAR はホストの絵なので、空いていても（持っていた人が抜けたあとなど）、
 *   ほかが全部使われているときだけ使う
 * - 全部使われていたら（定員と同じ数なので、ふつうは起きない）HOST_AVATAR
 *
 * random はテストで差し替える
 */
export function pickAvatar(
  used: readonly number[],
  asHost: boolean,
  random = Math.random,
): number {
  if (asHost) return HOST_AVATAR;
  const free = freeAvatars(used);
  const others = free.filter((i) => i !== HOST_AVATAR);
  const candidates = others.length > 0 ? others : free;
  return candidates[Math.floor(random() * candidates.length)] ?? HOST_AVATAR;
}

/**
 * Discord の部屋で、参加した人のアバターを選ぶ。Discord ではアイコンを読み込めないときだけイラストを出すので、
 * ホストも 01 に決めず、同じ部屋の人となるべく重ならないよう、使っている人が一番少ないものからランダムに選ぶ
 * （6 人目までは重ならない。定員はイラストの数より多いので、7 人目からは重なる）。random はテストで差し替える
 */
export function pickDiscordAvatar(
  used: readonly number[],
  random = Math.random,
): number {
  const counts = Array.from(
    { length: AVATAR_COUNT },
    (_, i) => used.filter((u) => u === i).length,
  );
  const fewest = Math.min(...counts);
  const candidates = counts.flatMap((n, i) => (n === fewest ? [i] : []));
  return candidates[Math.floor(random() * candidates.length)] ?? 0;
}

/**
 * ゲームのあいだのお題を決める（CLAUDE.md の「お題の出し方」）。始めたときと「もう一度」のときに使う。
 * none なら null。host ならホストが書いたお題（空なら null）。
 * random ならモードのお題の候補から 1 つ選ぶ。「もう一度」で選び直したことが分かるよう、
 * 候補が 2 つ以上あれば、前のお題（previous）は除く。random はテストで差し替える
 */
export function pickPrompt(
  mode: Mode,
  style: PromptStyle,
  customPrompt: string,
  previous: string | null,
  random = Math.random,
): string | null {
  switch (style) {
    case "none":
      return null;
    case "host":
      return customPrompt.trim() || null;
    case "random": {
      const candidates = MODE_PROMPTS[mode];
      const others = candidates.filter((c) => c !== previous);
      const pool = others.length > 0 ? others : candidates;
      return pool[Math.floor(random() * pool.length)] ?? null;
    }
  }
}

/** 「もう一度」で決めるお題に使う、部屋の状態 */
type PromptSettings = {
  mode: Mode;
  promptStyle: PromptStyle;
  /** ホストが書いたお題 */
  customPrompt: string;
  /** 前のゲームのお題 */
  prompt: string | null;
};

/**
 * 「もう一度」のときの次のお題を決める。いまの出し方のまま決め直す
 * （ホストが決めるなら同じお題、ランダムなら選び直す、なしならお題なし）。
 * 決められないとき（ホストが決めるで、お題が空のとき）は error を返す。そのときは部屋を何も変えない。random はテストで差し替える
 */
export function playAgainPrompt(
  room: PromptSettings,
  random = Math.random,
): { prompt: string | null } | { error: string } {
  const prompt = pickPrompt(
    room.mode,
    room.promptStyle,
    room.customPrompt,
    room.prompt,
    random,
  );
  // 「ホストが決める」で空なら始められない（「はじめる」と同じ）
  if (room.promptStyle === "host" && prompt === null) {
    return { error: "お題を入れてください" };
  }
  return { prompt };
}
