import type { RoomState } from "@repo/shared";
import { Eye } from "lucide-react";
import { Screen } from "../layout/Screen";
import { PHASE_LABELS } from "../phases";
import { PlayerProgress } from "./PlayerProgress";
import "./Watching.css";

type Props = {
  roomState: RoomState;
};

/** 観戦している人に出す、次のゲームの説明。参加を希望していれば次のゲームから参加者になり、していなければ観戦のまま */
export const nextGameNote = (roomState: RoomState): string =>
  roomState.watchers.some((w) => w.waiting)
    ? "空きがあれば、次のゲームから参加できます。"
    : "待機画面に戻ったら、参加に切り替えられます。";

/**
 * 観戦している人が、投稿とコメントのあいだに待つ画面。みんながどこまで終わったかだけを出す（写真とコメントは届かない）。
 * ひっくり返しが始まったら Reveal を観戦する。
 * 待機中は、ほかの人と同じ待機画面（Lobby）を出す
 */
export function Watching({ roomState }: Props) {
  return (
    <Screen>
      <div className="watching">
        <Eye className="watching-icon" aria-hidden="true" />
        <h1>いまゲーム中です（{PHASE_LABELS[roomState.phase]}）</h1>
        <p className="lead">
          共有が始まったら、見られます。{nextGameNote(roomState)}
        </p>
        <section className="card watching-progress">
          <PlayerProgress roomState={roomState} />
        </section>
      </div>
    </Screen>
  );
}
