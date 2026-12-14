import type { PostId } from "@repo/shared";
import { X } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Room } from "../room";
import { RoomPhoto } from "./RoomPhoto";
import "./PhotoViewer.css";

// 小さく出している写真（待ち画面など）を押したときに、画面いっぱいに出す（RoomPhoto の expandable）。
// 後ろを暗くして写真を大きく出し、右上の × ・Esc キー・写真の外を押して閉じる。
// 画面いっぱいに出した写真も、ふつうの写真と同じく拡大できる。
// 小さい写真の枠の CSS（.room-photo.thumb の中の文を隠すなど）が効かないよう、body の直下に出す

type Props = {
  open: boolean;
  onClose: () => void;
  room: Room;
  postId: PostId;
  alt: string;
  /** 写真の上に重ねるもの（虫眼鏡など）。小さく出している写真と同じものを渡す */
  children?: ReactNode;
};

/** 押してから離すまでに、これ（px）より動かなければ、写真の外を押したことにする（写真を動かしたときに閉じないように） */
const TAP_SLOP = 4;

export function PhotoViewer({
  open,
  onClose,
  room,
  postId,
  alt,
  children,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  /** 写真の外（暗いところ・写真の枠の余白）か */
  const isOutside = (target: EventTarget) =>
    target === ref.current ||
    (target instanceof HTMLElement && target.classList.contains("room-photo"));

  return createPortal(
    // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは、Esc キーと × ボタンで閉じる（写真の外を押すのは、マウス・指のため）
    <dialog
      ref={ref}
      className="photo-viewer"
      aria-label={alt}
      onPointerDown={(e: PointerEvent<HTMLDialogElement>) => {
        press.current = isOutside(e.target)
          ? { x: e.clientX, y: e.clientY }
          : null;
      }}
      onClick={(e) => {
        const p = press.current;
        press.current = null;
        if (
          p &&
          isOutside(e.target) &&
          Math.hypot(e.clientX - p.x, e.clientY - p.y) <= TAP_SLOP
        ) {
          onClose();
        }
      }}
      // Esc キーで閉じたときも、開いているかどうかの状態をそろえる
      onClose={(e) => {
        if (e.target === e.currentTarget && open) onClose();
      }}
    >
      {open && (
        <RoomPhoto
          room={room}
          postId={postId}
          alt={alt}
          className="viewer"
          fitMagnifiers
        >
          {children}
        </RoomPhoto>
      )}
      <button
        type="button"
        className="photo-viewer-close"
        aria-label="閉じる"
        title="閉じる"
        onClick={onClose}
      >
        <X size={24} aria-hidden="true" />
      </button>
    </dialog>,
    document.body,
  );
}
