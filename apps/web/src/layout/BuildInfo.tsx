import { APP_VERSION } from "../version";
import "./BuildInfo.css";

/** ビルドしたコミットの番号。GitHub Actions のデプロイのときだけ入る（.github/workflows/ci.yml） */
const COMMIT: string | undefined = import.meta.env.VITE_COMMIT_SHA;

/**
 * トップ画面（Discord では待機画面）の左下に出す、バージョンとビルド番号（コミット番号の先頭 7 文字）。例: "v0.9 (42ed455)"。
 * いま開いているのがどのコードか、確かめるため。
 * 開発サーバーと、手元からデプロイしたときは、どのコミットか決まらないので "v0.9 (dev)" と出す
 */
export function BuildInfo() {
  return (
    <p className="build-info">
      v{APP_VERSION} ({COMMIT ? COMMIT.slice(0, 7) : "dev"})
    </p>
  );
}
