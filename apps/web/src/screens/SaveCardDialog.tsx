import { Download, ExternalLink, Send } from "lucide-react";
import { useState } from "react";
import type { CardSize } from "../card/cardLayout";
import type { SaveMethod } from "../card/saveMethod";
import { IN_DISCORD } from "../discord";
import { Modal } from "../layout/Modal";
import "./SaveCardDialog.css";

const CARD_SIZES: { value: CardSize; label: string; hint: string }[] = [
  {
    value: "auto",
    label: "自動",
    hint: "投稿された写真に最適な大きさにします",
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
  /** 画像を作って、保存・送信しているところなら、その方法 */
  saving: SaveMethod | null;
  /** 保存・送信できなかった理由 */
  error: string | null;
  onClose: () => void;
  onSave: (size: CardSize, method: SaveMethod) => void;
};

/**
 * ふりかえりの「保存」で、視点カードの画像の大きさを選ぶポップアップ。
 * Discord の中では画像を端末に保存できないので、「DM に送信」と「ブラウザで開く」（開いたブラウザで保存する）にする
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
  const busy = saving !== null;
  return (
    <Modal open={open} onClose={onClose} title="画像を保存">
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
        {IN_DISCORD && (
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => onSave(size, "open")}
          >
            <ExternalLink size={18} aria-hidden="true" />
            {saving === "open" ? "作成中…" : "ブラウザで開く"}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => onSave(size, "deliver")}
        >
          <Icon size={18} aria-hidden="true" />
          {saving === "deliver"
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
