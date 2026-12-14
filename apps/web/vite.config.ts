import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { APP_VERSION } from "./src/version.ts";

/**
 * いまのバージョンの GitHub の Release の本文を、GitHub が HTML にしたもの（src/releaseNotes.ts で使う）。
 * 環境変数 RELEASE_NOTES_REPO（hiraganas/mikata など）があるときだけ読む（デプロイのビルド。.github/workflows/ci.yml）。
 * Release がないときや読めないときは、空の文字列にして、ビルドは続ける（変更内容を出さないだけ）
 */
async function fetchReleaseHtml(mode: string): Promise<string> {
  const env = loadEnv(mode, ".", "RELEASE_NOTES_");
  const repo = env.RELEASE_NOTES_REPO;
  if (!repo) return "";
  const tag = `v${APP_VERSION}`;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/releases/tags/${tag}`,
      {
        headers: {
          Accept: "application/vnd.github.html+json",
          "User-Agent": "release-notes",
          // リポジトリは公開なので、なくても読める。回数の制限をゆるめるために付ける
          ...(env.RELEASE_NOTES_TOKEN && {
            Authorization: `Bearer ${env.RELEASE_NOTES_TOKEN}`,
          }),
        },
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { body_html } = (await res.json()) as { body_html?: string };
    // リンクは、遊んでいる画面を移らないよう、別のタブで開く
    return (body_html ?? "").replaceAll(
      "<a ",
      '<a target="_blank" rel="noopener noreferrer" ',
    );
  } catch (e) {
    console.warn(
      `::warning::GitHub の Release ${tag} を読めなかったので、変更内容を出しません（${e}）`,
    );
    return "";
  }
}

export default defineConfig(async ({ mode }) => ({
  define: {
    "import.meta.env.VITE_RELEASE_HTML": JSON.stringify(
      await fetchReleaseHtml(mode),
    ),
  },
  plugins: [
    react(),
    // PWA（apps/web/CLAUDE.md の「PWA」）。Service Worker（sw.js）は、ビルドしたときだけ作る。
    // pnpm dev では動かさない（端末に保存した古いファイルのせいで、変更が反映されなくなるため）
    VitePWA({
      // 新しいバージョンは、すぐには使わない。トップ画面で「新しいバージョンがあります」と出し、押したら切り替える（src/pwa.ts）
      registerType: "prompt",
      // 登録は src/pwa.ts で行う（Discord の中では登録しないため）
      injectRegister: false,
      // マニフェストは public/manifest.webmanifest に書いている
      manifest: false,
      workbox: {
        // 端末に保存しておく（プリキャッシュする）画面のファイル。/api（部屋の情報・写真）は保存しない。
        // フォント（太さと文字の範囲ごとに分かれていて、全部で数 MB ある）と、HEIC の写真を変換する部品（3MB ほど）は、
        // 全部を先に保存すると最初に重くなるので、使ったときに保存する（下の runtimeCaching）
        globPatterns: ["**/*.{html,js,css,webp,png,svg,ico,webmanifest}"],
        // OGP の画像（ogp.png）は、画面では使わないので保存しない
        globIgnores: ["**/heicWorker-*.js", "ogp.png"],
        // 画面の URL（/ など）を開いたら、保存した index.html を返す。
        // /api・/discord-cdn と、ファイル（ライセンスの全文など、拡張子のあるもの）は、そのままサーバーに送る
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/discord-cdn\//, /\.[^/]+$/],
        // 前のバージョンの保存したファイルを消す
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // フォントと HEIC の変換の部品は、一度読み込んだら端末に保存して、次からはそれを使う
            // （名前に中身のハッシュが入っているので、同じ名前のファイルは変わらない）
            urlPattern: ({ request, sameOrigin, url }) =>
              sameOrigin &&
              url.pathname.startsWith("/assets/") &&
              (request.destination === "font" ||
                request.destination === "worker"),
            handler: "CacheFirst",
            options: {
              cacheName: "mikata-assets",
              expiration: { maxEntries: 400 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    // 開発サーバーでは、/api（WebSocket も含む）を Worker の開発サーバー（pnpm dev:worker）に中継する。
    // pnpm dev なら両方が同時に起動する
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        ws: true,
      },
    },
  },
}));
