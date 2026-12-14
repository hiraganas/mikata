import { useEffect, useRef, useState } from "react";
import ReactCrop, { type PercentCrop } from "react-image-crop";
import "react-image-crop/dist/ReactCrop.css";
import { CROP_MIN_SIZE } from "./photoConfig";

const FULL_CROP: PercentCrop = {
  unit: "%",
  x: 0,
  y: 0,
  width: 100,
  height: 100,
};

const ARIA_LABELS = {
  cropArea: "切り抜く範囲",
  nwDragHandle: "左上の角",
  nDragHandle: "上の辺",
  neDragHandle: "右上の角",
  eDragHandle: "右の辺",
  seDragHandle: "右下の角",
  sDragHandle: "下の辺",
  swDragHandle: "左下の角",
  wDragHandle: "左の辺",
};

/** Tab キーでフォーカスが移る要素 */
const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Props = {
  /** 切り抜く写真の URL */
  src: string;
  /** 前回の切り抜き範囲。切り抜き直すときに使う */
  initialCrop: PercentCrop | null;
  /** 決定したとき。crop が null なら写真全体を使う */
  onConfirm: (crop: PercentCrop | null) => void;
  onCancel: () => void;
  /** 処理中はボタンを押せなくする */
  busy: boolean;
};

/** 写真を切り抜く画面。画面全体に重ねて出す */
export function CropDialog({
  src,
  initialCrop,
  onConfirm,
  onCancel,
  busy,
}: Props) {
  const [crop, setCrop] = useState<PercentCrop>(initialCrop ?? FULL_CROP);
  const dialogRef = useRef<HTMLDivElement>(null);

  // 開いたら切り抜き画面にフォーカスを移し、閉じたら元の場所に戻す
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialogRef.current?.focus();
    return () => previous?.focus();
  }, []);

  // Esc で閉じる。Tab でフォーカスが切り抜き画面の外（後ろの画面）に出ないようにする
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (e.key === "Escape") {
        if (!busy) onCancel();
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE),
      );
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      const outside = !dialog.contains(active);
      if (e.shiftKey && (active === first || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div
      ref={dialogRef}
      className="crop-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-title"
      tabIndex={-1}
    >
      <div className="crop-head">
        <div>
          <div id="crop-title" className="crop-title">
            写真を切り抜く
          </div>
          <div className="crop-hint">
            枠を動かしたり、角をドラッグして大きさを変えたりできます。
          </div>
        </div>
        <button
          type="button"
          className="crop-cancel"
          onClick={onCancel}
          disabled={busy}
        >
          もどる
        </button>
      </div>
      <div className="crop-stage">
        <ReactCrop
          crop={crop}
          onChange={(_, percentCrop) => setCrop(percentCrop)}
          minWidth={CROP_MIN_SIZE}
          minHeight={CROP_MIN_SIZE}
          keepSelection
          ariaLabels={ARIA_LABELS}
          disabled={busy}
        >
          <img src={src} alt="切り抜く写真" />
        </ReactCrop>
      </div>
      <div className="crop-actions">
        <button
          type="button"
          className="btn ghost"
          onClick={() => onConfirm(null)}
          disabled={busy}
        >
          全体を使う
        </button>
        <button
          type="button"
          className="btn"
          onClick={() =>
            onConfirm(crop.width > 0 && crop.height > 0 ? crop : null)
          }
          disabled={busy}
        >
          決定
        </button>
      </div>
    </div>
  );
}
