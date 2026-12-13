// ブラウザのアドレスバーなどの色を、画面の背景の色にする。
// index.html の theme-color は Discord の埋め込みの色にしているので、開いたらすぐに戻す（apps/web/CLAUDE.md の「OGP」）。
// index.html に直接書いたスクリプトは CSP（_headers）で止めているので、別のファイルにしている
document.querySelector('meta[name="theme-color"]').content = "#f4f6ea";
