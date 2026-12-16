import type { Mode, Phase } from "@repo/shared";
import type { ReactNode } from "react";
import logo from "../assets/logo.webp";
import { MODE_INFO } from "../modes";
import { PHASE_LABELS, PHASES } from "../phases";
import "./Header.css";

type Props = {
  phase: Phase;
  /** いまのモード。ゲーム中だけ、進み具合のバーの上に出す。部屋の状態がまだ届いていなければ null */
  mode: Mode | null;
  /** 左上に置くもの（退出ボタンと、ゲームの途中のホストの中断ボタン） */
  leading?: ReactNode;
  /** 右上に置くもの（「設定」と、ゲーム中の「メンバー」、Discord の待機画面のヘルプ） */
  trailing?: ReactNode;
};

/** 進み具合のバーに出すフェーズ。待機（lobby）はゲームの前なので出さない */
const STEPS: readonly Phase[] = PHASES.filter((p) => p !== "lobby");

/**
 * 部屋に入っているあいだ、上に出すヘッダー。ゲーム中はいまのフェーズを出す。
 * ロゴは真ん中に置き、左に退出・中断、右にメンバー・設定を置く。
 * ゲーム中は、進み具合のバーの上に、いまのモードの名前を出す（待機画面には、モードの絵と名前を大きく出している）。
 * ルーム ID は出さない（待機画面には大きく出し、ゲーム中は「メンバー」の一覧に出す）
 */
export function Header({ phase, mode, leading, trailing }: Props) {
  const current = STEPS.indexOf(phase);
  return (
    <header className="app-header">
      <div className="app-header-row">
        <div className="app-header-start">{leading}</div>
        <img
          src={logo}
          alt="ミカタ！"
          className="logo"
          width={800}
          height={320}
        />
        <div className="app-header-end">{trailing}</div>
      </div>
      {phase !== "lobby" && mode && (
        <p className="app-header-mode">
          <span className="app-header-mode-label">
            <span className="visually-hidden">モード: </span>
            {MODE_INFO[mode].label}
          </span>
        </p>
      )}
      {phase !== "lobby" && (
        <ol className="steps" aria-label="フェーズ">
          {STEPS.map((p, i) => (
            <li
              key={p}
              className={i < current ? "done" : i === current ? "now" : ""}
              aria-current={i === current ? "step" : undefined}
            >
              {PHASE_LABELS[p]}
            </li>
          ))}
        </ol>
      )}
    </header>
  );
}
