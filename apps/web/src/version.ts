/**
 * アプリのバージョン。上げたら、GitHub に同じ番号の Release（v1.1 など）を作る。
 * Release の本文が、更新したあとに出す「変更内容」になる（apps/web/CLAUDE.md の「変更内容のお知らせ」）。
 * ビルドの設定（vite.config.ts）からも読むので、ほかのファイルを import しない
 */
export const APP_VERSION = "1.1";
