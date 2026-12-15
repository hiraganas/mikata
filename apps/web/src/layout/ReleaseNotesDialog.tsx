import { useEffect } from "react";
import { markReleaseSeen, RELEASE_HTML } from "../releaseNotes";
import { APP_VERSION } from "../version";
import { Modal } from "./Modal";
import "./ReleaseNotesDialog.css";

/** 新しいバージョンになって初めて開いたときに出す、変更内容（GitHub の Release の本文） */
export function ReleaseNotesDialog({ onClose }: { onClose: () => void }) {
  // 出したときに、見たことにする（閉じずにアプリを終えても、次に開いたときにまた出さない）
  useEffect(markReleaseSeen, []);

  return (
    <Modal open onClose={onClose} title={`v${APP_VERSION} の変更内容`}>
      <div
        className="release-notes"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: 中身は、このリポジトリの Release を GitHub が安全な HTML にしたもので、書けるのはチームの人だけ
        dangerouslySetInnerHTML={{ __html: RELEASE_HTML ?? "" }}
      />
    </Modal>
  );
}
