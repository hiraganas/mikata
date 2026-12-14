import { AVATAR_COUNT } from "@repo/shared";
import { useState } from "react";
import waitingArt from "../assets/avatar-waiting.webp";
import a01 from "../assets/avatars/01.webp";
import a02 from "../assets/avatars/02.webp";
import a03 from "../assets/avatars/03.webp";
import a04 from "../assets/avatars/04.webp";
import a05 from "../assets/avatars/05.webp";
import a06 from "../assets/avatars/06.webp";
import { discordCdnUrl } from "../discord";
import "./Avatar.css";

// 参加者のアバターのイラスト。番号はサーバーが参加したときに選ぶ（Web 版では、同じ部屋の中で重ならない）。
// 元の絵（2048px の PNG）を、絵のまわりで正方形に切り抜き、128px の WebP にしたもの
const AVATARS: readonly string[] = [a01, a02, a03, a04, a05, a06];

if (AVATARS.length !== AVATAR_COUNT) {
  console.warn("アバターのイラストの数が AVATAR_COUNT と合っていません");
}

/** アバターのイラストの URL（画像に描くときに使う） */
export function avatarArt(index: number): string {
  return AVATARS[index] ?? (AVATARS[0] as string);
}

type Props = {
  /** アバターの番号（Player の avatar）。null なら眠っている鳥の絵（待機画面の空いている枠と、観戦している人） */
  index: number | null;
  /** Discord のアイコンの URL（Player の avatarUrl）。あればイラストの代わりに出す */
  url?: string | null;
  /** 大きさ（px）。ふだんは 28 */
  size?: number;
  className?: string;
};

/**
 * 参加者のアバター。名前と一緒に出すので、読み上げでは読まない。
 * Discord の部屋では Discord のアイコンを丸く切って出し、読み込めなければイラストを出す
 */
export function Avatar({ index, url, size = 28, className }: Props) {
  // 読み込めなかったアイコンの URL。別の URL になったら、もう一度試す
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const icon = url && url !== failedUrl ? discordCdnUrl(url) : null;
  const classes = ["avatar", icon ? "avatar-icon" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <img
      src={icon ?? (index === null ? waitingArt : avatarArt(index))}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={classes}
      draggable={false}
      onError={icon && url ? () => setFailedUrl(url) : undefined}
    />
  );
}
