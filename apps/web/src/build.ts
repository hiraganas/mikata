/** ビルドしたコミットの番号。GitHub Actions のデプロイのときだけ入る（.github/workflows/ci.yml） */
const COMMIT: string | undefined = import.meta.env.VITE_COMMIT_SHA;

/** ビルド番号（コミット番号の先頭 7 文字）。開発サーバーと、手元からデプロイしたときは、どのコミットか決まらないので dev */
export const BUILD_NUMBER = COMMIT ? COMMIT.slice(0, 7) : "dev";
