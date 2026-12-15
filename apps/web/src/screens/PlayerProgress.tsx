import type { Player, PlayerId, RoomState } from "@repo/shared";
import { CircleCheck, Unplug } from "lucide-react";
import { Avatar } from "../avatar/Avatar";
import "./PlayerProgress.css";

type Props = {
  roomState: RoomState;
  /** 自分の参加者 ID。観戦している人は渡さない */
  me?: PlayerId;
};

/** まだ終わっていない人に出す言葉。コメントする写真が 1 枚だけなら、何枚目かは出さない */
function workingLabel(phase: RoomState["phase"], player: Player): string {
  if (phase !== "commenting") return "考え中…";
  const photo = player.commentingPhoto;
  return photo && photo.total > 1
    ? `書いています… ${photo.number} / ${photo.total} 枚目`
    : "書いています…";
}

/** 投稿・コメントの待ち画面と、観戦している人の画面で、みんながどこまで終わったかを出す */
export function PlayerProgress({ roomState, me }: Props) {
  const { phase, mode } = roomState;
  // アイデアハックの投稿では、写真を出すのはホストだけ
  const players =
    phase === "posting" && mode === "ideahack"
      ? roomState.players.filter((p) => p.isHost)
      : roomState.players;
  return (
    <ul className="progress-list">
      {players.map((p) => (
        <li key={p.id} className="progress-item">
          <Avatar index={p.avatar} url={p.avatarUrl} />
          <span className="member-name">
            {p.name}
            {p.id === me && "（あなた）"}
          </span>
          {p.done ? (
            <span className="progress-status done">
              <CircleCheck size={14} aria-hidden="true" />
              {phase === "commenting" ? "書き終えた" : "投稿済み"}
            </span>
          ) : !p.connected ? (
            <span className="progress-status">
              <Unplug size={14} aria-hidden="true" />
              切断中
            </span>
          ) : (
            <span className="progress-status">{workingLabel(phase, p)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
