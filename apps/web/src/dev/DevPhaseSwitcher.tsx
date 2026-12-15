import {
  MODE_PROMPTS,
  type Phase,
  PhaseSchema,
  type RoomState,
} from "@repo/shared";
import { PHASE_LABELS, PHASES } from "../phases";
import type { Room } from "../room";
import "./DevPhaseSwitcher.css";

/** トップ画面から直接フェーズを選んだときに使う、仮の部屋。サーバーにはつながない */
const DEV_ROOM: Room = {
  roomId: "123456",
  playerId: "dev-player",
  token: "dev",
};

/** 仮の部屋の状態 */
export const DEV_STATE: RoomState = {
  roomId: DEV_ROOM.roomId,
  phase: "lobby",
  watching: false,
  discord: null,
  mode: "casual",
  promptStyle: "none",
  customPrompt: null,
  // 投稿画面のお題の見た目を確かめられるよう、入れておく（待機画面では使わない）
  prompt: MODE_PROMPTS.casual[0] ?? null,
  players: [
    {
      id: DEV_ROOM.playerId,
      name: "開発用",
      isHost: true,
      avatar: 0,
      avatarUrl: null,
      connected: true,
      done: false,
      commentingPhoto: null,
    },
  ],
  leftPlayers: [],
  watchers: [],
  step: 0,
  deadline: null,
  myPost: null,
  photos: [],
  myComments: {},
  reveal: null,
  awaitingNextGame: false,
};

export const isDevRoom = (room: Room | null) => room === DEV_ROOM;

type Props = {
  room: Room | null;
  phase: Phase;
  onChange: (room: Room | null, phase: Phase) => void;
};

/**
 * 開発用: 画面を直接切り替える。開発サーバーでだけ出す（デプロイした画面には出さない）。
 * 仮の部屋（DEV_STATE）はサーバーにつながないので、画面の形を見るだけに使う（写真は読み込めない）
 */
export function DevPhaseSwitcher({ room, phase, onChange }: Props) {
  return (
    <div className="dev-bar">
      <label>
        開発用: 画面{" "}
        <select
          value={room ? phase : "top"}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "top") onChange(null, "lobby");
            else onChange(room ?? DEV_ROOM, PhaseSchema.parse(value));
          }}
        >
          <option value="top">トップ</option>
          {PHASES.map((p) => (
            <option key={p} value={p}>
              {PHASE_LABELS[p]}（{p}）
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
