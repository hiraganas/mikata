import type { RoomId } from "@repo/shared";
import { useEffect, useRef, useState } from "react";
import { canReconnect } from "../api";
import { IN_DISCORD } from "../discord";
import { INITIAL_LEGAL_DOC } from "../legalLinks";
import { formatRoomId, type Room } from "../room";
import { clearSession, loadCurrentSession } from "../session";
import "../layout/Modal.css";

/**
 * 開き直したときに、前に入っていた部屋（ブラウザに保存していた参加者の情報）。
 * 自動では戻らず、トップ画面で ReconnectDialog を出して、戻るか聞く。
 * もう戻れなければ（部屋の後片付けのあとや、接続が切れたままで退出したことになったあとなど）、聞かずに保存していた情報を消す。
 * 戻れるか確かめているあいだと、聞く部屋がないときは room が null。
 * pending は、まだ確かめているか、聞いているあいだ true
 */
export function useSavedRoom(): {
  room: Room | null;
  pending: boolean;
  clear: () => void;
} {
  // Discord では保存しない（開くたびに、Discord のユーザーで同じ参加者に戻る）。
  // 利用規約・プライバシーポリシーの URL で開いたときは、文書を読みに来たので聞かない
  // （保存していた情報は消さないので、次にふつうに開いたときに聞く）
  const [saved, setSaved] = useState<Room | null>(() =>
    IN_DISCORD || INITIAL_LEGAL_DOC ? null : loadCurrentSession(),
  );
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!saved || checked) return;
    let cancelled = false;
    // 確かめられなかったとき（インターネットにつながっていないなど）は、戻れるものとして聞く
    void canReconnect(saved)
      .catch(() => true)
      .then((ok) => {
        if (cancelled) return;
        if (ok) {
          setChecked(true);
        } else {
          // ゲームのあとで、退出せずに閉じるのがふつうなので、お知らせは出さない
          clearSession(saved.roomId);
          setSaved(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [saved, checked]);

  return {
    room: checked ? saved : null,
    pending: saved !== null,
    clear: () => setSaved(null),
  };
}

type Props = {
  roomId: RoomId;
  /** ルーム ID を文に出さない（設定の「プライバシーモード」） */
  roomIdHidden: boolean;
  onReconnect: () => void;
  onCancel: () => void;
};

/**
 * 開き直したときに、トップ画面に重ねて出す「再接続しますか？」のポップアップ。
 * 左に「キャンセル」、右に色の付いた「再接続」を置く。
 * 外側（暗くしたところ）を押しても閉じない（押しまちがえて、部屋から抜けないように）。Esc キーは「キャンセル」と同じ
 */
export function ReconnectDialog({
  roomId,
  roomIdHidden,
  onReconnect,
  onCancel,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const reconnectRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // showModal() は最初のボタン（キャンセル）にフォーカスを置くので、「再接続」に移す
    // （Enter キーで、部屋から抜けるほうを選ばないように）
    reconnectRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby="reconnect-title"
      aria-describedby="reconnect-text"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <h2 id="reconnect-title" className="confirm-title">
        再接続しますか？
      </h2>
      <p id="reconnect-text" className="confirm-text">
        前に入っていたルーム
        {!roomIdHidden && `（ルーム ID ${formatRoomId(roomId)}）`}
        に戻ります。キャンセルすると、このルームから抜けます。
      </p>
      <div className="confirm-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          キャンセル
        </button>
        <button
          ref={reconnectRef}
          type="button"
          className="btn"
          onClick={onReconnect}
        >
          再接続
        </button>
      </div>
    </dialog>
  );
}
