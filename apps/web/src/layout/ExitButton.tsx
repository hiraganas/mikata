import type { Phase } from "@repo/shared";
import { LogOut } from "lucide-react";
import { useRef } from "react";
import { useBackdropClose } from "./useBackdropClose";
import "./Modal.css";
import "./ExitButton.css";

type Props = {
  /** いまのフェーズ。ゲームの途中なら、確認のポップアップの文を変える */
  phase: Phase;
  /** 観戦しているか。観戦している人は写真もコメントも出していないので、説明の文を変える */
  watching: boolean;
  onExit: () => void;
};

/** 確認のポップアップの見出しと説明。抜けた人の写真とコメントを消すか残すかは、サーバーの決まりと同じ（#149） */
function confirmText(
  phase: Phase,
  watching: boolean,
): { title: string; text: string } {
  if (watching && phase !== "lobby") {
    return {
      title: "観戦をやめて、退出しますか？",
      text: "待機画面に戻るまで、このルームには入り直せません。",
    };
  }
  switch (phase) {
    case "lobby":
      return {
        title: "ルームから退出しますか？",
        text: "もう一度入るときは、ルーム ID を入れ直してください。",
      };
    case "posting":
    case "commenting":
      return {
        title: "ゲームの途中ですが、退出しますか？",
        text: "あなたの写真とコメントは消えます。待機画面に戻るまで、このルームには入り直せません。",
      };
    case "reveal":
    case "result":
      return {
        title: "ゲームの途中ですが、退出しますか？",
        text: "あなたの写真とコメントは、ほかの人の画面に残ります。待機画面に戻るまで、このルームには入り直せません。",
      };
  }
}

/**
 * 退出ボタン（アイコンだけ）。押すと確認のポップアップを出す。
 * 待機画面だけでなく、ゲームの途中でも出す（#149）。
 * ポップアップはブラウザ標準の confirm() ではなく、<dialog> を自分たちの見た目で出す
 */
export function ExitButton({ phase, watching, onExit }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const close = () => dialogRef.current?.close();
  const backdrop = useBackdropClose(close);
  const { title, text } = confirmText(phase, watching);

  return (
    <>
      <button
        type="button"
        className="exit-button"
        aria-label="退出"
        title="退出"
        onClick={() => dialogRef.current?.showModal()}
      >
        <LogOut size={22} aria-hidden="true" />
      </button>
      {/* Esc キー（<dialog> の標準の動き）や、外側（暗くしたところ）を押しても閉じる */}
      <dialog
        ref={dialogRef}
        className="modal"
        aria-labelledby="exit-title"
        {...backdrop}
      >
        <h2 id="exit-title" className="confirm-title">
          {title}
        </h2>
        <p className="confirm-text">{text}</p>
        <div className="confirm-actions">
          <button type="button" className="btn ghost" onClick={close}>
            キャンセル
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              close();
              onExit();
            }}
          >
            退出する
          </button>
        </div>
      </dialog>
    </>
  );
}
