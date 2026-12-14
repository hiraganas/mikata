import { type PromptStyle, PromptStyleSchema } from "@repo/shared";
import recommendBubble from "../../assets/recommend-bubble.svg";
import { PromptInput } from "../../form/PromptInput";
import { PROMPT_STYLE_LABEL } from "../../modes";

type PromptStyleFieldProps = {
  style: PromptStyle;
  /** いまのモードのはじめの出し方。このボタンの上に「オススメ！」の吹き出しを出す（ホストがほかを選んでも動かさない） */
  recommended: PromptStyle;
  isHost: boolean;
  /** ホストが書いているお題（手元の文） */
  text: string;
  onChangeStyle: (style: PromptStyle) => void;
  onChangeText: (text: string) => void;
};

/**
 * お題の出し方の切り替え（なし・ランダム・ホストが決める）と、その下の 1 行（説明か、お題の入力欄）。
 * 下の 1 行は、出し方が変わっても高さを変えない。
 * ホスト以外は切り替えを押せず、いまの出し方が見えるだけ。選ばないので、「オススメ！」と下の 1 行は出さない
 */
export function PromptStyleField({
  style,
  recommended,
  isHost,
  text,
  onChangeStyle,
  onChangeText,
}: PromptStyleFieldProps) {
  return (
    <div className={isHost ? "lobby-prompt" : "lobby-prompt viewer"}>
      <div className="lobby-prompt-head">
        <span id="prompt-style-title" className="lobby-prompt-title">
          お題
          {/* スマホでは切り替えと並べる幅が足りないので、PC だけで出す（Lobby.css） */}
          {!isHost && (
            <span className="count lobby-prompt-chooser">
              {" "}
              （ホストが選択）
            </span>
          )}
        </span>
        <fieldset
          className="segmented"
          aria-labelledby="prompt-style-title"
          disabled={!isHost}
        >
          {PromptStyleSchema.options.map((s) => (
            // 吹き出しは label のとなりに置く（選んでいるボタンにマウスを乗せたときの filter が、吹き出しにかからないように）
            <span key={s} className="segmented-item">
              <label>
                <input
                  type="radio"
                  name="prompt-style"
                  checked={style === s}
                  onChange={() => onChangeStyle(s)}
                />
                {PROMPT_STYLE_LABEL[s]}
                {/* 吹き出しは読み上げないので、どれがオススメかは文で伝える */}
                {isHost && s === recommended && (
                  <span className="visually-hidden">（オススメ）</span>
                )}
              </label>
              {isHost && s === recommended && (
                // モードが変わって別のボタンに移ると作り直されるので、そのたびにふわっと出る
                <span className="recommend-bubble appear" aria-hidden="true">
                  <img src={recommendBubble} alt="" />
                  <span className="recommend-bubble-text">オススメ！</span>
                </span>
              )}
            </span>
          ))}
        </fieldset>
      </div>
      {isHost && (
        <div className="lobby-prompt-body">
          {style === "host" ? (
            <PromptInput
              value={text}
              onChange={onChangeText}
              placeholder="お題を入れてください"
            />
          ) : (
            <p className="lobby-prompt-note">
              {style === "random"
                ? "お題をランダムに選びます"
                : "お題はなし！好きな写真を選ぼう！"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
