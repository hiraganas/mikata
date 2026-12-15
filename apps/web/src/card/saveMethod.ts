/**
 * 視点カードの画像の渡し方。
 * - deliver: 端末に保存する（Discord の中では、自分の DM に送る）
 * - open: Discord の外のブラウザで開く（Discord の中だけ。開いたブラウザで保存してもらう）
 */
export type SaveMethod = "deliver" | "open";
