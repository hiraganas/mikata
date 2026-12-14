// 視点カードの画像の、並べ方と大きさ。描くのは viewpointCard.ts

/**
 * 1 枚ぶんのカードの画像の大きさ。
 * auto は、写真とコメントに合わせて高さが変わる。portrait は縦長（9:16）、landscape は横長（16:9）、square は正方形の決まった大きさ
 */
export type CardSize = "auto" | "portrait" | "landscape" | "square";

/** 全部まとめた画像で、カードを横に何枚並べるか（5・6 枚は横 3 × 縦 2、7・8 枚は横 4 × 縦 2） */
export function cardColumns(count: number): number {
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  if (count <= 6) return 3;
  return 4;
}

/** 画像に入れる日時（例: 2026.12.14 15:12） */
export function cardDateText(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const ymd = `${date.getFullYear()}.${two(date.getMonth() + 1)}.${two(date.getDate())}`;
  return `${ymd} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
