// フォント: Zen Maru Gothic（OFL）。Fontsource で入れ、外部 CDN は使わない。
// 使う太さだけ読み込む（CSS の font-weight と合わせる）
import "@fontsource/zen-maru-gothic/400.css";
import "@fontsource/zen-maru-gothic/700.css";
import "@fontsource/zen-maru-gothic/900.css";
// 全画面で使う見た目。部品ごとの CSS（部品の .tsx で読み込む）より先に読み込み、部品の CSS で上書きできるようにする
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { prepareDeviceInfo } from "./deviceInfo";
import { setupPwa } from "./pwa";
import { applySettings } from "./settings";

// 保存していた設定（高コントラストモード）を、画面を出す前に反映する
applySettings();

// PWA: Service Worker の登録と、「アプリとして追加」の準備（開発サーバーと Discord の中では登録しない）
setupPwa();

// 利用状況の統計に使う端末の情報を、部屋につなぐ前に読んでおく
void prepareDeviceInfo();

const root = document.getElementById("root");
if (!root) {
  throw new Error("#root が見つかりません");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
