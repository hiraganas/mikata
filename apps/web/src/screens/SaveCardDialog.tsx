import { Download, Send } from "lucide-react";
import { useState } from "react";
import type { CardSize } from "../card/cardLayout";
import { IN_DISCORD } from "../discord";
import { Modal } from "../layout/Modal";
import "./SaveCardDialog.css";

const CARD_SIZES: { value: CardSize; label: string; hint: string }[] = [
  {
    value: "auto",
    label: "自動",
    hint: `投稿された写真に最適な大きさで${IN_DISCORD ? "送信" : "保存"}します`,
  },
  {
    value: "square",
    label: "正方形",
    hint: "Instagram の投稿に最適です",
  },
  {
    value: "portrait",
    label: "縦長",
    hint: "Instagram のストーリーや TikTok などに最適です",
  },
  {
    value: "landscape",
    label: "横長",
    hint: "X の投稿に最適です",
  },
];

type Props = {
  open: boolean;
  /** 画像を作って、保存・送信しているところか */
  saving: boolean;
  /** 保存・送信できなかった理由 */
  error: string | null;
  onClose: () => void;
  onSave: (size: CardSize) => void;
};

/**
 * ふりかえりの「保存」で、視点カードの画像の大きさを選ぶポップアップ。
 * Discord の中では画像を端末に保存できないので、「DM に送信」にする
 */
export function SaveCardDialog({
  open,
  saving,
  error,
  onClose,
  onSave,
}: Props) {
  const [size, setSize] = useState<CardSize>("auto");
  const Icon = IN_DISCORD ? Send : Download;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={IN_DISCORD ? "画像を DM に送信" : "画像を保存"}
    >
      <fieldset className="card-sizes" aria-label="画像の大きさ">
        {CARD_SIZES.map((s) => (
          <label key={s.value} className="card-size">
            <input
              type="radio"
              name="card-size"
              checked={size === s.value}
              onChange={() => setSize(s.value)}
            />
            <span className="card-size-text">
              <span className="card-size-label">{s.label}</span>
              <span className="hint">{s.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="save-card-actions">
        <button
          type="button"
          className="btn"
          disabled={saving}
          onClick={() => onSave(size)}
        >
          <Icon size={18} aria-hidden="true" />
          {saving
            ? IN_DISCORD
              ? "送信中…"
              : "作成中…"
            : IN_DISCORD
              ? "DM に送信"
              : "保存"}
        </button>
      </div>
    </Modal>
  );
}
