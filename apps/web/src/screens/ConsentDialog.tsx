import { useState } from "react";
import { LegalLink, useLegalDocs } from "../layout/LegalDocs";
import { Modal } from "../layout/Modal";

type Props = {
  /** 両方に同意して「続行」を押したとき */
  onAgree: () => void;
};

/**
 * Discord 版で、初めて開いたとき（規約かポリシーを変えたあとに初めて開いたときも）に出す、同意のポップアップ（#171）。
 * 「利用規約に同意」「プライバシーポリシーに同意」の両方にチェックを入れると「続行」を押せる。
 * 同意しないと遊べないので、同意しないボタンや × は出さず、Esc キーや外側を押しても閉じない
 */
export function ConsentDialog({ onAgree }: Props) {
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const legal = useLegalDocs();

  return (
    <Modal open title="利用規約に同意">
      <p className="consent-lead">
        ミカタ！で遊ぶには、利用規約とプライバシーポリシーへの同意が必要です。
      </p>
      <div className="consent-checks">
        {/* リンクを押しても、チェックは切り替わらない（ラベルの中のボタンを押したときは、チェックボックスに届かない） */}
        <label className="check-row">
          <input
            type="checkbox"
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
          />
          <span>
            <LegalLink onClick={() => legal.open("terms")}>利用規約</LegalLink>
            に同意
          </span>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={privacy}
            onChange={(e) => setPrivacy(e.target.checked)}
          />
          <span>
            <LegalLink onClick={() => legal.open("privacy")}>
              プライバシーポリシー
            </LegalLink>
            に同意
          </span>
        </label>
      </div>
      <button
        type="button"
        className="btn modal-submit"
        disabled={!terms || !privacy}
        onClick={onAgree}
      >
        続行
      </button>
      {legal.modals}
    </Modal>
  );
}
