import type { Phase, PlayerId } from "@repo/shared";
import { Crown, Ellipsis, UserX } from "lucide-react";
import { useState } from "react";
import { Modal } from "../../layout/Modal";

type HostMenuButtonProps = {
  /** 操作する相手。参加者か、待機画面の観戦者 */
  player: { id: PlayerId; name: string };
  /** Discord の部屋か（キックした人がもう一度入る方法の説明が変わる） */
  discordRoom: boolean;
  /** 渡さなければ「ホストを譲渡」を出さない（観戦している人には譲れないため） */
  onTransferHost?: (playerId: PlayerId) => void;
  /** ban は、「このルームでの再参加を許可しない」にチェックを入れたか */
  onKick: (playerId: PlayerId, ban: boolean) => void;
  /** いまのフェーズ。ゲームの途中では、譲渡・キックしたときにどうなるかの説明が変わる */
  phase: Phase;
  /** 部屋の参加者の数（キックする人も入れる） */
  playerCount: number;
};

/** ポップアップの中身: 操作を選ぶ → 確かめる */
type MenuStep = "menu" | "transfer" | "kick";

/**
 * ホストの画面で、ほかの人の行の右端に置く「…」ボタン。待機画面の参加者の一覧と、ゲーム中のヘッダーの参加者の一覧に置く。
 * 押すとポップアップで「ホストを譲渡」「部屋からキック」を選び、確かめてから行う（どちらもゲームの途中でもできる）
 */
export function HostMenuButton({
  player,
  discordRoom,
  onTransferHost,
  onKick,
  phase,
  playerCount,
}: HostMenuButtonProps) {
  const [step, setStep] = useState<MenuStep | null>(null);
  // 「このルームでの再参加を許可しない」。メニューを開くたびに、チェックを外した状態に戻す
  const [ban, setBan] = useState(false);
  const close = () => setStep(null);
  const who = `${player.name}さん`;

  return (
    <>
      <button
        type="button"
        className="member-action"
        aria-label={`${who}の操作`}
        aria-haspopup="dialog"
        onClick={() => {
          setBan(false);
          setStep("menu");
        }}
      >
        <Ellipsis size={18} aria-hidden="true" />
      </button>
      <Modal open={step !== null} onClose={close} title={who}>
        {step === "menu" && (
          <div className="menu-actions">
            {onTransferHost && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setStep("transfer")}
              >
                <Crown size={18} aria-hidden="true" />
                ホストを譲渡
              </button>
            )}
            <button
              type="button"
              className="btn ghost danger"
              onClick={() => setStep("kick")}
            >
              <UserX size={18} aria-hidden="true" />
              部屋からキック
            </button>
          </div>
        )}
        {step === "transfer" && (
          <>
            <p className="confirm-text">
              {who}をホストにしますか？あなたはホストではなくなり、
              {phase === "lobby"
                ? "モードを選んだりゲームを始めたりできなくなります。"
                : "ゲームを進められなくなります。"}
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn ghost"
                onClick={() => setStep("menu")}
              >
                もどる
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  close();
                  onTransferHost?.(player.id);
                }}
              >
                譲渡する
              </button>
            </div>
          </>
        )}
        {step === "kick" && (
          <>
            <p className="confirm-text">
              {who}を部屋から外しますか？
              {kickNote({ who, phase, playerCount, discordRoom, ban })}
            </p>
            <label className="check-row kick-ban">
              <input
                type="checkbox"
                checked={ban}
                onChange={(e) => setBan(e.target.checked)}
              />
              このルームでの再参加を許可しない
            </label>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn ghost"
                onClick={() => setStep("menu")}
              >
                もどる
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  close();
                  onKick(player.id, ban);
                }}
              >
                キックする
              </button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

/**
 * キックの確認に添える説明。待機中は、もう一度入れること。
 * ゲームの途中は「退出」と同じく、投稿・コメントのあいだなら写真とコメントが消えること、
 * 残りが 1 人になってゲームが終わること、ゲームが終わるまで入り直せないことを伝える（CLAUDE.md の「退出」）。
 * ban（再参加を許可しない）なら、もう一度入る方法の代わりに、入れなくなることを伝える
 */
function kickNote({
  who,
  phase,
  playerCount,
  discordRoom,
  ban,
}: {
  who: string;
  phase: Phase;
  playerCount: number;
  discordRoom: boolean;
  ban: boolean;
}): string {
  const banned = "このルームには、参加も観戦もできなくなります。";
  if (phase === "lobby") {
    if (ban) return banned;
    return discordRoom
      ? "アクティビティを開き直せば、もう一度入れます。"
      : "ルーム ID を入れれば、もう一度入れます。";
  }
  const erased =
    phase === "posting" || phase === "commenting"
      ? `${who}の写真と、${who}が書いたコメントは消えます。`
      : "";
  // ふりかえりでは、1 人になってもゲームを終えない（サーバーの endsAfterLeave と同じ）
  if (phase !== "result" && playerCount - 1 <= 1) {
    return `${erased}残りがあなた 1 人になるので、ゲームは終わります。`;
  }
  if (ban) return erased + banned;
  return (
    erased +
    (discordRoom
      ? "ゲームが終わるまでは、アクティビティを開き直すと観戦できます。"
      : "ゲームが終わって待機画面に戻るまで、入り直せません。")
  );
}
