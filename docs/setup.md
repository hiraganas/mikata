# 環境構築の手順

このリポジトリを clone したあと、Claude Code にこのファイルを読ませて環境構築を進めてもらうための手順書。

人がやること:

1. リポジトリを clone して、そのフォルダで Claude Code を開く
2. 「`docs/setup.md` に沿って環境構築して」と頼む
3. Claude Code に頼まれたこと（ブラウザでのログインなど）をする

以下は Claude Code 向けの手順。

## 進め方のルール

- 手順は上から順に進める。各ステップの「確認」が通ってから次に進む。
- コマンドが失敗したら、出力をそのまま見せて止まる。推測で別の方法に切り替えない。
- 次のことは、実行する前に必ず人に確認を取る。
  - OS 全体に入るもの（Node.js など）のインストールや更新
  - Cloudflare 上のリソース（R2 バケットなど）の作成
  - デプロイ（`wrangler deploy` など）
- `.dev.vars` などの秘密情報が入るファイルはコミットしない。
- 「未決」となっている手順に当たったら、`CLAUDE.md` の該当箇所を読む。そこでも決まっていなければ、止めて人に質問する。

## 1. 前提のツールを確かめる

次のコマンドでバージョンを確かめ、結果を人に見せる。

```sh
git --version
node --version
```

- Node.js は 22.12 以上なら動く（Wrangler と Vite が 22.12 以上を求めている）。開発と CI でそろえている版は、ルートの `.node-version` に書いてある（いまは 24）。
- **すでに入っている Node.js は、22.12 以上なら入れ替えない。** pnpm と同じく、人がほかのプロジェクトで別の版を使っていることがあり、OS 全体の Node.js を入れ替えるとそちらに影響する。fnm・Volta・mise などのバージョン管理ツールを使っている人は、`.node-version` を読んで自動で切り替わる。
- Node.js が入っていない場合や 22.12 より古い場合だけ、人に確認してから `.node-version` の版を入れる。
- OS（Windows / macOS / Linux）によって入れ方が違うので、先に人の OS を確かめる。

確認: `git` と `node` のバージョンが表示され、`node` が 22.12 以上である。

## 2. pnpm のバージョンを確かめる

パッケージマネージャは pnpm で、バージョンは 10 系に固定している（`CLAUDE.md` の「技術スタック」）。固定するのはこのリポジトリの中だけで、ルートの `package.json` の `packageManager`（例: `pnpm@10.x.y`）に書いたバージョンが使われる。

- **すでに入っている pnpm は、バージョンが 10 系でなくても入れ替えない。** 人がほかのプロジェクトで別のバージョンの pnpm を使っていることがあり、グローバルの pnpm を入れ替えるとそちらに影響する。`npm install -g pnpm@10` や `corepack enable` のように、OS 全体の pnpm を変えるコマンドは実行しない。
- pnpm が入っていない場合だけ、人に確認してから入れる。入れ方は、その時点の pnpm の公式ドキュメントで確かめる。

リポジトリのルートで実行する。

```sh
pnpm --version
```

- `packageManager` に書かれたバージョンが表示されれば次に進む。
- 別のバージョンが表示された場合は、出力をそのまま見せて止まり、人に質問する。グローバルの pnpm を入れ替えて合わせることはしない。
- 初めて実行したときは、`packageManager` のバージョンの pnpm がダウンロードされるので、ネットワークが要る。

確認: リポジトリのルートで、`pnpm --version` が `packageManager` に書かれたバージョンを表示する。

## 3. 依存パッケージを入れる

リポジトリのルートで実行する。

```sh
pnpm install
```

確認: エラーなく終わる。続けて `pnpm typecheck`・`pnpm test`・`pnpm lint` を実行し、エラーが出ないことも確かめる。

## 4. Cloudflare（Wrangler）の準備

- Wrangler は `apps/worker` の依存パッケージとして、手順 3 で入っている。グローバルには入れない。
- **ローカルの開発サーバーを動かすだけなら、Cloudflare へのログインは要らない。** R2 などの binding は手元で再現される。
- デプロイは、`main` に入ったときに GitHub Actions が自動で行う（下の「自動デプロイ」）。ふだんはこの手順を飛ばしてよい。
- 急ぎで手元からデプロイする人だけ、Cloudflare にログインする。ブラウザでの認証が要るので人にやってもらう。どのアカウントを使うかは、先に人に確認する。
- 手元からデプロイするときは `pnpm deploy:worker` を使う。`pnpm deploy` は pnpm に元からあるコマンドで、別の動きをするので使わない。

```sh
pnpm --filter @repo/worker exec wrangler login
```

- ローカル用の秘密情報は `apps/worker/.dev.vars` に書く（Wrangler の決まり）。ふだんの開発では要らない。Discord Activity を手元で試すときだけ、`apps/worker/.dev.vars.example` を `.dev.vars` に写して値を書く（下の「Discord Activity」）。

確認: ログインした場合は `pnpm --filter @repo/worker exec wrangler whoami` でアカウントが表示される。

## 5. 開発サーバーを起動する

リポジトリのルートで実行する。フロントエンド（Vite）と Worker（Wrangler）の開発サーバーが同時に起動する。

```sh
pnpm dev
```

確認: `http://localhost:5173/` をブラウザで開くと画面が表示される。`http://localhost:5173/api/health` を開くと `{"status":"ok",...}` が返る（Vite が Worker に中継している）。

- 起動した直後は、Worker の準備ができる前に `/api` を開くと `http proxy error` が出ることがある。数秒待ってからもう一度開く。
- 片方だけ起動したいときは `pnpm dev:web`（画面だけ。`/api` は使えない）か `pnpm dev:worker`（ビルドした画面と API を `http://127.0.0.1:8787` で返す）を使う。
- 画面のファイルに付けるセキュリティのヘッダー（CSP など。`apps/web/public/_headers`）は、`5173` では付かない。付けた状態で確かめるときは `http://127.0.0.1:8787` を開く。
- PWA（Service Worker・ホーム画面に追加）は、`5173` では動かない。確かめるときは `http://127.0.0.1:8787` を開く。画面を変えたら、`pnpm --filter @repo/web build` でビルドし直す。Service Worker が古い画面を返し続けるときは、ブラウザの開発者ツールの Application → Service workers で Unregister し、Storage の「Clear site data」で消す。

- コマンドが変わっていたら、`CLAUDE.md` の「コマンド」と、ルートの `package.json` の `scripts` を見る。それでも分からなければ、止めて質問する。

## 6. 終わったら

- 何をインストール・設定したかを、人に短く報告する。
- 手順書どおりに進まなかったところがあれば、この手順書の直し方を提案する。

## 自動デプロイ（一度だけ。Cloudflare アカウントの持ち主がやる）

`main` に入ると、GitHub Actions（`.github/workflows/ci.yml` の `deploy`）が Cloudflare にデプロイする。そのために、GitHub に Cloudflare の API トークンを登録しておく。チームの一人が一度やれば、ほかの人は何もしなくてよい。

API トークンの作成と登録は、人にやってもらう（Claude Code はトークンを扱わない）。

1. Cloudflare のダッシュボードで「My Profile > API Tokens > Create Token」を開き、テンプレート「Edit Cloudflare Workers」でトークンを作る。対象のアカウントは、デプロイ先のアカウントだけにする。
2. GitHub のリポジトリの「Settings > Environments > production」を開き、Environment secrets に `CLOUDFLARE_API_TOKEN` という名前でトークンを登録する。
3. 同じ画面の Environment variables に `CLOUDFLARE_ACCOUNT_ID` があるか確かめる（なければ、Cloudflare のアカウント ID を登録する）。
4. production の「Deployment branches」が `main` だけになっているか確かめる。

確認: `main` に PR がマージされたあと、GitHub の「Actions」で `deploy` が成功している。

`deploy` は、Worker のデプロイのあとに R2 のライフサイクルのルール（`apps/worker/r2-lifecycle.json`）も設定する。そのため、API トークンには R2 を編集する権限（Workers R2 Storage: Edit）も要る。テンプレート「Edit Cloudflare Workers」には入っている。「R2 のライフサイクルのルールを設定する」の手順だけが権限のエラーで失敗したら、トークンの権限を確かめる。

送りすぎを止める回数の制限（`apps/worker/wrangler.jsonc` の `ratelimits`）は、Cloudflare の Workers の Rate Limiting を使う。ダッシュボードで作っておくものはない。`namespace_id` が、同じ Cloudflare アカウントのほかの Worker と重なっていないことだけ確かめる。

## 新しいバージョンを出す

アプリのバージョンを上げると、使っている人が次に開いたときに、GitHub の Release の本文が「変更内容」として出る。本文はそのまま画面に出るので、使う人が読む文として書く（画像は出ない）。

ふだんの変更は `develop` にためておき、バージョンを上げるときに `main` に入れる（`CLAUDE.md` の「ブランチの流れ」）。

1. `apps/web/src/version.ts` の `APP_VERSION` を上げた PR を、`develop` に入れる（例: `1.1`）。
2. 手元で `develop` を動かして（`pnpm dev`）、最後まで遊べるか確かめる。
3. `develop` から `main` への PR を作る（タイトルは `v1.1` など）。説明に、このバージョンで閉じる Issue を `closes #N` でまとめて書く。
4. CI が通ったら、「Create a merge commit」でマージする。本番にデプロイされる。`develop` は消さない。
5. GitHub の「Releases > Draft a new release」で、タグを `v1.1`（`v` ＋ 同じ番号）、Target を `main` にし、本文に変更内容を書いて公開する。
6. `release.yml` が `main` をデプロイし直し、変更内容が画面に入る。

確認: GitHub の「Actions」で、Release を公開したあとの `CI` の `deploy` が成功している。

- 本文をあとから直したときも、自動でデプロイし直す。もう見た人には、もう一度は出ない。
- バージョンを上げずにデプロイしたとき（ビルド番号だけが変わったとき）は、変更内容は出ない。

## Discord Activity（一度だけ。Discord のアプリの持ち主がやる）

Discord のボイスチャンネルで、アクティビティとして遊べるようにする設定。Discord Developer Portal（https://discord.com/developers/applications）で、アプリの画面を開いて行う。設定とトークンの扱いは、人にやってもらう（Claude Code はトークンを扱わない）。

1. **Activities > Settings** で、アクティビティを有効にする。スマホでも遊べるよう、対応する端末に iOS・Android も入れ、スマホの向きは縦（Portrait）にする。
   - Max Participants（最大人数）は `8` にする（`packages/shared` の `DISCORD_ROOM_CAPACITY` と同じ数）。一覧に出る人数の目安で、超えた人が開くのは止められない。9 人目からは、アプリが観戦する人として入れる。
2. **Activities > URL Mappings** に、次の 2 つを入れる。
   - `/` → `mikata.hiraganas.workers.dev`（画面と API。Worker がそのまま返す）
   - `/discord-cdn` → `cdn.discordapp.com`（参加者のアイコン。アクティビティの中では、外のサイトから直接読み込めないため）
3. **OAuth2 > Redirects** に `https://127.0.0.1` を入れる（Discord の決まりで、何か 1 つ要る。実際には使わない）。
   - **General Information** の Terms of Service URL に `https://mikata.hiraganas.workers.dev/terms`、Privacy Policy URL に `https://mikata.hiraganas.workers.dev/privacy` を入れる（開くと、それぞれの文書を開いた状態で出る）。
4. **Installation** の Guild Install に、スコープ `applications.commands`・`bot` と、Bot の権限 View Channels・Send Messages・Embed Links・Attach Files を入れる。そのリンクから、遊ぶ Discord サーバーにアプリを入れる（Bot が VC のチャットに写真を送るため）。アプリの待機画面の「アプリをサーバーに追加」からも、同じ権限で入れられる。
5. 秘密情報を Worker に登録する。値は OAuth2 の Client ID・Client Secret と、Bot の Token（**Reset Token** で出す）。Cloudflare にログインして、`apps/worker` で次を実行し、聞かれた値を貼る。

   ```sh
   pnpm --filter @repo/worker exec wrangler secret put DISCORD_CLIENT_ID
   pnpm --filter @repo/worker exec wrangler secret put DISCORD_CLIENT_SECRET
   pnpm --filter @repo/worker exec wrangler secret put DISCORD_BOT_TOKEN
   ```

   - 秘密情報は Cloudflare の側に残るので、デプロイし直しても消えない。リポジトリや `wrangler.jsonc` には書かない。
   - 3 つのどれかがないと、Discord の API（`/api/discord/*`）は 503 を返す。Web 版はそのまま動く。

確認: Discord のボイスチャンネルに入り、アクティビティの一覧からこのアプリを開く。はじめての人には許可を求める画面が出て、許可すると待機画面になる（自分の Discord の名前とアイコンが出る）。写真のコメントを開き終えたとき（本人のコメントを発表し、みんなのコメントを全部開いたとき）に、VC のチャットに写真とコメントが届き、続けて、全部を 1 枚にまとめた画像が届く。

- 手元で試すときは、`apps/worker/.dev.vars` に同じ 3 つの値を書いて `pnpm dev:worker` を起動し、`cloudflared tunnel --url http://127.0.0.1:8787` などで公開した URL に、Discord の **Activities > URL Mappings** の `/` を一時的に変える（Vite の `5173` は、知らないホスト名からのアクセスを断るので使わない）。試し終わったら `/` を元に戻す。

## 利用状況の統計（一度だけ。Cloudflare にログインできる人がやる）

プレイ回数などの統計を、TelemetryDeck（Organization の namespace は `com.hiraganas`）に送るための設定。アプリの ID と namespace は `apps/worker/src/telemetry.ts` に書いてある（公開してよい値）。

1. 参加者の ID を元に戻せない文字列に変えるための鍵を作り、Worker に登録する。鍵は画面に出ない。

   ```sh
   node -e "console.log(crypto.randomBytes(32).toString('hex'))" | pnpm --filter @repo/worker exec wrangler secret put TELEMETRY_HASH_KEY
   ```

   - **登録は一度だけ。** 変えると、同じ人が別の人として数えられる。
   - この鍵がないと、統計は送らない（ゲームはそのまま遊べる）。手元の `.dev.vars` には書かない。

確認: 本番で 1 回遊んでから、TelemetryDeck（https://dashboard.telemetrydeck.com）で `Game.started`・`Game.played`・`Game.finished` が届いているか見る。無料プランでは、届くまでに 1 時間から 1 日かかる。送れなかったときは、Cloudflare の Worker のログに「統計を送れませんでした」と出る。

## この手順書の更新

開発サーバーのコマンドや確認用のエンドポイントを変えたら、手順 5 も直す。pnpm の固定バージョンを変えたときは、`package.json` の `packageManager` と `CLAUDE.md` の「技術スタック」をそろえる。Node.js の版を変えるときは `.node-version` だけを直す（CI もそこから読む）。動く最低の版（いまは 22.12）が変わったら、手順 1 も直す。
