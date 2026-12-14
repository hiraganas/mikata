import { APP_VERSION } from "./version";

// 新しいバージョンになって初めて開いたときに、変更内容を出すか（apps/web/CLAUDE.md の「変更内容のお知らせ」）。
// 変更内容は、GitHub の Release の本文。デプロイのビルドで、HTML にしたものを画面に埋め込む（vite.config.ts）。
// 見たバージョンは、この端末のブラウザに保存する。サーバーには送らない

/** いまのバージョンの Release の本文（HTML）。Release がまだないときと、開発サーバーでは null */
export const RELEASE_HTML: string | null =
  import.meta.env.VITE_RELEASE_HTML || null;

const KEY_PREFIX = "mikata:";
const SEEN_KEY = `${KEY_PREFIX}seen-version`;

/** この仕組みがなかったころのバージョン。前から使っていて、見たバージョンが残っていない人は、これを使っていたことにする */
const FIRST_VERSION = "1.0";

/** バージョンの大小。a のほうが新しければ正の数。「1.10」は「1.9」より新しい */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [
    number[],
    number[],
  ];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

type Visit = {
  /** いまのバージョン */
  version: string;
  /** いまのバージョンの変更内容があるか */
  hasNotes: boolean;
  /** 最後に見たバージョン。残っていなければ null */
  seen: string | null;
  /** 前にこのアプリを使ったことがあるか */
  usedBefore: boolean;
};

/**
 * 変更内容を出すか（show）と、出さずに、いまのバージョンを見たことにするか（markSeen）。
 * - 初めて使う人には出さない（更新ではないため）
 * - ビルド番号だけが変わったときは、バージョンが同じなので出さない
 * - 何回ぶんかまとめて上がっていても、出すのはいまのバージョンのものだけ
 * - 変更内容がまだない（Release を作る前にデプロイした）ときは、見たことにせず、次に開いたときに出せるようにする
 */
export function checkVisit({ version, hasNotes, seen, usedBefore }: Visit): {
  show: boolean;
  markSeen: boolean;
} {
  const before =
    seen && /^\d+(\.\d+)*$/.test(seen)
      ? seen
      : usedBefore
        ? FIRST_VERSION
        : version;
  const updated = compareVersions(version, before) > 0;
  return { show: updated && hasNotes, markSeen: !updated && before !== seen };
}

/** いまのバージョンの変更内容を見たことを残す */
export function markReleaseSeen() {
  try {
    window.localStorage.setItem(SEEN_KEY, APP_VERSION);
  } catch {
    // プライベートブラウズや容量の上限で保存できないときは、何もしない
  }
}

function visit(): boolean {
  try {
    const { show, markSeen } = checkVisit({
      version: APP_VERSION,
      hasNotes: RELEASE_HTML !== null,
      seen: window.localStorage.getItem(SEEN_KEY),
      usedBefore: Object.keys(window.localStorage).some((key) =>
        key.startsWith(KEY_PREFIX),
      ),
    });
    if (markSeen) markReleaseSeen();
    return show;
  } catch {
    // 保存を読めないときは、更新したかが分からないので出さない（開くたびに出てしまうため）
    return false;
  }
}

/**
 * このアプリを開いたときに、変更内容を出すか。
 * 使ったことがあるかは、保存したものがあるかで見るので、ほかの部分が何かを保存する前に、最初に一度だけ決める
 */
export const SHOWS_RELEASE_NOTES = visit();
