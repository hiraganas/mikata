import { DISCORD_ROOM_CAPACITY, type RoomState } from "@repo/shared";
import { Eye } from "lucide-react";
import { Screen } from "../layout/Screen";
import { PHASE_LABELS } from "../phases";
import "./Watching.css";

type Props = {
  roomState: RoomState;
};

/**
 * 観戦している人（Discord でゲームの途中に開いた人と、部屋がいっぱいで入れなかった人）が、
 * 待っているあいだの画面。ひっくり返しが始まったら Reveal を観戦し、次のゲームが始まるときに参加者になる
 */
export function Watching({ roomState }: Props) {
  const full = roomState.phase === "lobby";
  return (
    <Screen>
      <div className="watching">
        <Eye className="watching-icon" aria-hidden="true" />
        <h1>
          {full
            ? `この部屋はいっぱいです（${DISCORD_ROOM_CAPACITY} 人まで）`
            : `いまゲーム中です（${PHASE_LABELS[roomState.phase]}）`}
        </h1>
        <p className="lead">
          {full
            ? "空きができたら、自動で入ります。"
            : "共有が始まったら、見られます。次のゲームから参加できます。"}
        </p>
      </div>
    </Screen>
  );
}
