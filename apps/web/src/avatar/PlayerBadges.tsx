import type { Player } from "@repo/shared";
import { Crown, Unplug } from "lucide-react";

/** ホストを一番上にし、そのあとは入った順のまま並べる（元の配列は書き換えない） */
export const hostFirst = (players: readonly Player[]): Player[] =>
  [...players].sort((a, b) => Number(b.isHost) - Number(a.isHost));

type Props = {
  player: Player;
  /** 自分の行か（「あなた」を出す） */
  isMe: boolean;
};

/**
 * 参加者の名前の右に出すバッジ（ホスト・あなた・切断中）。待機画面の参加者の一覧と、ヘッダーの参加者の一覧で使う。
 * 待機画面のスマホの幅と、左右に分ける PC の幅では、Lobby.css で文字を隠し、アイコンだけにする（文字は読み上げ用に残す）
 */
export function PlayerBadges({ player, isMe }: Props) {
  return (
    <>
      {player.isHost && (
        <span className="badge">
          <Crown size={12} aria-hidden="true" />
          <span className="badge-label">ホスト</span>
        </span>
      )}
      {isMe && <span className="badge muted me-badge">あなた</span>}
      {!player.connected && (
        <span className="badge muted">
          <Unplug size={12} aria-hidden="true" />
          <span className="badge-label">切断中</span>
        </span>
      )}
    </>
  );
}
