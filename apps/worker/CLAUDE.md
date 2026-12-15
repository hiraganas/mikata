# apps/worker の CLAUDE.md

サーバー（Cloudflare Workers + Hono + Durable Objects）で作業するときのガイド。プロダクトの仕様・判断の基準・コマンド・作業のルールは、ルートの `CLAUDE.md` にある。画面側のルールは `apps/web/CLAUDE.md` にある。

## 部屋の設計（決定）

- **1 部屋 = 1 Durable Object。** 参加者、フェーズ、投稿、コメント、全員の WebSocket 接続は、その部屋の Durable Object が持つ。
- **写真の画像は R2 に置く。** Durable Object には R2 のキーだけを保存する。
- **フェーズの進行は Alarms で行う。**
- **状態はメモリに置かない。** Hibernation で Durable Object のメモリは消えるので、部屋の状態は SQLite ストレージに、接続ごとの情報（参加者 ID など）は WebSocket の attachment に保存する。例外は、消えても困らない一時的な情報（リアクションの連打の回数など）だけ。
- **WebSocket のメッセージは Zod で検証する。** スキーマは `packages/shared` に置く。

## ルーム ID（決定）

- **使用中のルーム ID は台帳で持つ。** アプリ全体で 1 つの Durable Object（`RoomRegistry`、名前は `global`）が、ルーム ID と部屋の Durable Object の ID（`newUniqueId` で毎回新しく作る）の対応を持つ。ルーム ID をそのまま `idFromName` に使うと、使い回したときに前の部屋のデータに当たるため。ルーム ID は乱数で選び、使用中なら引き直す。
- **ルーム ID は、部屋の後片付け（下の「後片付け」）のときに台帳から消し、使い回せるようにする。** 後片付けが動かなかったときの保険として、作ってから一定時間たったルーム ID も期限切れにする（`src/roomConfig.ts` の `ROOM_ID_RESERVATION_MS`）。
- **総当たり対策は、Workers の Rate Limiting で、ルーム ID を試せる回数を制限する**（下の「送りすぎの制限」）。ルーム ID は 90 万通りしかなく、制限がないと、プログラムを使って短い時間で全部試せてしまうため。当てずっぽうで入れたとしても、入れるのは `lobby` の部屋だけで、ホストが参加者の一覧で気づいてキックできる。

## 送りすぎの制限

アカウントなしでだれでも使えるので、プログラムで大量に送られても、ほかの人が困らないようにする。**値はどれも仮**で、ふつうに遊んでいれば当たらない大きさにしている。遊んでいて当たる人がいたら、上げる。

- **部屋に入る前は、Worker で、IP アドレスごとに数える**（Workers の Rate Limiting。上限は `wrangler.jsonc` の `ratelimits`、数えるときのキーは `src/rateLimit.ts` の `clientKey`）。超えたら 429 を返し、画面には「アクセスが集中しています。少し待ってから、もう一度試してください」と出す。
  - 部屋を作る（`ROOM_CREATE_LIMITER`）: 1 分に 60 回。ルーム ID を使い切られないようにするため。
  - 6 桁のルーム ID を使う API の全部（`ROOM_LOOKUP_LIMITER`）: 1 分に 1800 回。部屋を探す前に数えるので、どの API を使っても、ルーム ID を試せる速さは変わらない。1 つの IP アドレスから 90 万通りを全部試すには、8 時間以上かかる。学校や会場の Wi-Fi では大勢が同じ IP アドレスになり、写真の読み込みも数えるので、これより厳しくするときは、大勢で遊べなくならないか確かめる。
  - Discord の API を呼ぶもの（`DISCORD_AUTH_LIMITER`。`/api/discord/token` と `/api/discord/rooms`）: 1 分に 600 回。送りすぎると、Discord のほうで、このアプリ全体が止められるため。Discord の中から開いた人は、Discord のプロキシを通るので、全員が同じ IP アドレスに見えるものとして、大きめにしている。
  - 回数は Cloudflare の拠点ごとの、おおよその数。ぴったりでは止まらない。
- **部屋に入ったあとは、部屋の Durable Object で、参加者ごとに数える**（上限は `src/roomConfig.ts`）。数えた時刻はメモリに置く（上の「状態はメモリに置かない」の例外）。
  - WebSocket のメッセージ: 超えたら接続を閉じる。`CloseCode` ではなく 1008 で閉じるので、画面は部屋から出ずにつなぎ直す。
  - 写真と、VC のチャット・DM に送る画像: 超えたら 429 を返す。
  - リアクション: 超えた分を捨てる（決まりごとはルートの `CLAUDE.md` の「リアクション」）。
- **大きさは、全部読む前に止める。** JSON の本文・写真・WebSocket のメッセージに、それぞれ上限がある。写真と、VC のチャットに送る画像は、本文を読む前に、送ってよい人か（トークン・フェーズ・回数）も確かめる（`room.ts` の `checkUpload`・`checkResultPost`・`checkDmImage`）。本文を読んでいるあいだに変わることがあるので、保存・送信するときに、もう一度確かめる。
- **WebSocket は、`hello` が届くまで、ほかのメッセージを受け付けない**（届いたら閉じる）。つなぐだけならルーム ID を知っていればだれでもできるので、`hello` を送らないままの接続は、1 部屋に `PENDING_CONNECTIONS_MAX` 本までにし、超えたら古いものから閉じる。

## 参加者の見分け方と再接続（決定）

画面側（トークンの保存場所）は `apps/web/CLAUDE.md` にある。

- **参加すると、サーバーが参加者 ID と、本人だけが知るトークン（推測できない乱数）を発行する。**
- **再接続するときはトークンを送る。** サーバーはトークンで同じ参加者に戻す。ゲームが始まったあとでも、トークンがあれば戻れる。
- 参加者 ID は WebSocket の attachment に入れる。トークンはほかの人に送らない（部屋の状態にも含めない）。
- **投稿・コメント・共有のあいだは、接続が切れても参加者は消さず、「切断中」として扱う。** 参加者を消すのは、本人が「退出」を押したとき、ホストが「部屋からキック」したとき、Discord でアクティビティを閉じたとき（どれもゲームの途中でもできる）と、待機・ふりかえりで接続が切れたままのとき（次の項目）。
- **待機・ふりかえりでは、接続が切れて 15 秒たった人を、「退出」と同じ後始末（`removeFromRoom`）で外す。** 決まりごとはルートの `CLAUDE.md` の「退出」。
  - 切れた時刻は `players` の `away_since` に置く（つながっていれば NULL）。つながっている人が変わるたびに `updateConnections` が、いまの接続に合わせ直す（参加してから WebSocket でつながるまでも、切れていることにする）。待機・ふりかえりに移ったときと、誰もつながっていなかった部屋に人が来たときは、数え直す（`restartAwayTimers`）。
  - 外す時刻は `cleanup.ts` の `disconnectLeaveTime` で決め、Alarm で `leaveDisconnected` が 1 人ずつ外す。待つ時間は `src/roomConfig.ts` の `DISCONNECT_LEAVE_DELAY_MS`。
  - 待っているあいだも、部屋の状態の `connected` は true で送る（「切断中」を出さないため）。ふりかえりの「もう一度」のあとの「準備OK」は、切れている人が戻るか外れるまで待つ。
- **ゲームの途中の退出（#149）は `room.ts` の `removePlayer`。** ゲームの途中のキックも、同じ後始末（`removeFromRoom`）を使う。 決まりごとはルートの `CLAUDE.md` の「退出」。
  - 投稿・コメントのあいだは、抜けた人の投稿（R2 の写真も）・コメントと、その写真へのコメントを消す。そのあと、残った人が全員終えていれば進む（`everyoneDone`）。コメントでは、写真が消えてコメントする写真がなくなった人を、終えたことにする。
  - 共有・ふりかえりのあいだは、写真とコメントを残し、抜けた人の名前とアバターを `left_players` の表に移す（トークンは移さないので、戻れない）。部屋の状態の `leftPlayers` で送り、画面は撮った人・書いた人を、`players` と `leftPlayers` の両方から探す。`left_players` は、次のゲームが始まるとき（`beginNextGame`）に消す。
  - どちらを選ぶかは `game.ts` の `keepsLeaverContributions`。
  - 退出のあとで、つながっている参加者が 0 人になったら、進めずにすぐ片付ける（`cleanup`。下の「後片付け」）。
  - 投稿・コメント・ひっくり返しのあいだの退出で、退出していない参加者（切断中の人も数える）が 1 人だけになったら、ゲームを終えてすぐ片付ける（`game.ts` の `endsAfterLeave`）。残った人の接続は `CloseCode.GameOver` で閉じ、画面にポップアップを出してもらう。
- **投稿し終えたあとの「選び直す」は、`posting_editing` の表に置く**（`room.ts` の `resumePosting`）。投稿（`posts`）は消さずに、終えていないことにだけする。投稿し直したら（`post`）表から消し、`commenting` に進むときにも全部消す（選び直している途中の人も、前の投稿で進む）。
- **コメントで何枚目を書いているかは、画面が `viewPhoto` で知らせ、`commenting_photo` の表に投稿 ID で置く。** 写真を出したときとつなぎ直したときに画面が自動で送るので、受け付けないときもエラーは返さない。ほかの人には、番号と枚数（`players` の `commentingPhoto`）だけを送り、どの写真かは送らない。
- **アイデアハックの、ホストの写真 1 枚だけのゲーム**（決まりごとはルートの `CLAUDE.md` の「モード」）は、`game.ts` の `isSinglePhotoMode` で分ける。写真を送れるのはホストだけ（`canUploadPhoto`）、投稿で待つのもホストだけ（`postingPlayerIds`）、ホストも自分の写真にコメントする（`commentsOnPhoto`）。
  - 投稿のあいだにホストが変わったら、前のホストの写真を消す（`room.ts` の `dropNonHostPosts`。譲渡と、Discord でホストを移したとき）。
  - 投稿・コメントのあいだに写真を投稿した人が抜けたら、`beginNextGame(room, "lobby")` で待機に戻す（`abortsAfterPosterLeaves`）。画面で理由を出せるよう、部屋の状態より先に `{ type: "notice", notice: "posterLeft" }` を送る。
- **「準備OK」（共有の写真ごとと、ふりかえりの「もう一度」のあと）は、共有では切断中の人を待たない。** 押した人は `ready` の表に置き、次に進むたびに消す。取り消し（`unready`）が届いたら、その人を表から消す（`step` が違えば、もう進んだので何もしない）。そろったかは、押したとき（`ready`）だけでなく、だれかが切断・退出したときにも確かめる（`proceedIfReady`）。待っているあいだにホストから `advance` が届いたら、そろっていなくても進める（画面では 2 秒の長押し）。
- **「もう一度」の次のお題は、待っているあいだ `room.next_prompt` に置き、部屋の状態には入れない**（始まるまで、ほかの人に見せないため）。写真やコメントを消すのは、始まるとき（`beginNextGame`）。
- **観戦する人（Web 版も Discord も）は、`watchers` の表に、参加者とは別に置く。** トークンでつなぎ、部屋の状態は `watching: true` で送る。写真は `reveal` と `result` だけ返し、`commenting` でも返さない。
  - 待機中の参加と観戦の切り替え（`room.ts` の `switchWatching`。メッセージは `play` と `watch`）では、同じ ID とトークンのまま `players` と `watchers` のあいだを移す（つなぎ直さなくてよい）。
  - 参加を希望しているかは `waiting_since`（希望した時刻。していなければ NULL）で持つ。参加者に移すのは、希望していて、つながっている人だけ（`promoteWatchers`・`game.ts` の `watchersToPromote`）。Discord でゲームの途中に開いた人と、いっぱいで入れなかった人は、はじめから希望していることにする。
  - 接続が切れたままの観戦者も、参加者と同じく、待機・ふりかえりで 15 秒たったら外す（`removeWatcher`）。
  - 部屋の状態の `watchers` は、`lobby` では全員に、ほかのフェーズでは本人の分だけを送る。
- **再参加を許可しないキックは、`bans` の表に、人を見分けるキー（`banKey`。Discord のユーザー ID か、Web 版のブラウザごとの ID）を置く。** 参加するとき（`addPlayer`・`joinDiscord`）に確かめる。部屋の後片付けで消える。ブラウザごとの ID は、トークンと同じく、ほかの人に送らない。
- 画面は、本番ではトークンを `localStorage` に置くので、同じ人が 2 つのタブでつながりうる。サーバーは新しい接続を残して古い接続を切る。

## 写真（決定）

画面側（送る前の処理・表示のしかた）は `apps/web/CLAUDE.md` にある。

- **アップロードは Worker の API（HTTP）を通し、Worker が R2 に保存する。** 署名付き URL は R2 の S3 互換 API のキーが要り、設定と秘密情報が増えるので使わない。WebSocket では送らない（メッセージの大きさに上限があるため）。
- Worker は、送ってきたのがその部屋の参加者か（トークン）、3MB 以下か、JPEG か、長い辺が `PHOTO_MAX_LONG_SIDE`（`packages/shared`。画面が縮める大きさと同じ）以下かを確かめる。JPEG かと縦横の大きさは、ファイルの中身の区切りをたどって読む（`src/photo.ts` の `jpegSize`）。縦横も見るのは、ファイルは小さくても縦横がとても大きい画像を送られると、開いた人のブラウザのメモリを使い切ってしまうため。
- R2 のキーは `rooms/<部屋の Durable Object の ID>/<乱数>.jpg` のようにし、誰が撮ったかが分かる情報（参加者 ID など）を入れない。
- **写真を見られるのは、同じ部屋の参加者だけ。** R2 のバケットは公開しない。写真は Worker の API から、参加者のトークンを確かめてから返す。ほかの人の写真を返すのは `commenting` から。

## 後片付け（決定）

- **次のどれかになったら、部屋の Durable Object のデータ（`deleteAll`）と R2 の写真を消し、ルーム ID を解放する。** 時間を待つもの（上の 2 つ）は、時刻を Alarm で見る（下の「Durable Objects の注意点」のとおり、Alarm は 1 つなので、近いほうの時刻に合わせる）。
  - `result` になってから 1 時間たったとき
  - 部屋の全員の接続が切れてから、ゲームの途中なら 30 分、待機（`lobby`）なら 15 分たったとき（ふりかえりでは、切れて 15 秒で全員が退出したことになり、下の「退出で 0 人」で片付く）
  - ゲームの途中（`lobby` 以外）の退出で、つながっている参加者が 0 人になったとき（すぐに。`removeFromRoom` と `game.ts` の `closesAfterLeave`）
  - 投稿・コメント・ひっくり返しのあいだの退出で、退出していない参加者が 1 人だけになったとき（すぐに。`game.ts` の `endsAfterLeave`）
- 待ち時間は `src/roomConfig.ts` の `RESULT_CLEANUP_DELAY_MS`・`EMPTY_ROOM_CLEANUP_DELAY_MS`・`EMPTY_LOBBY_CLEANUP_DELAY_MS`。
- 保険として、R2 のバケットに、保存してから 1 日たった写真を消すライフサイクルのルールを置く。ルールは `r2-lifecycle.json` に書き、CI の `deploy` が `main` に入るたびに設定する（`pnpm --filter @repo/worker r2:lifecycle`）。ダッシュボードで直接変えると、次のデプロイで `r2-lifecycle.json` の内容に戻る。

## Discord Activity（決定。#97）

決まりごと（観戦・ホストの引き継ぎ・VC のチャットへの送信）はルートの `CLAUDE.md` の「Discord Activity」、Developer Portal と秘密情報の設定は `docs/setup.md` の「Discord Activity」にある。コードは `src/discord.ts`（Discord の API と Embed の中身）と、`src/index.ts` の `/api/discord/*`・`/api/rooms/:roomId/result-images`、`src/room.ts` の `joinDiscord`・`claimResultPost` など。

- **秘密情報（`DISCORD_CLIENT_ID`・`DISCORD_CLIENT_SECRET`・`DISCORD_BOT_TOKEN`）は `wrangler secret` と `.dev.vars` に置き、`wrangler.jsonc` には書かない。** どれかがなければ `/api/discord/*` は 503 を返し、Web 版はそのまま動く。`wrangler types` の型に出ないことがあるので、`discordConfig()` で確かめて読む。
- **入り方:** 画面が Discord の SDK で認可を取り、コードをサーバーに送る（`POST /api/discord/token`）。サーバーはアクセストークンに換えて画面に返す（保存しない）。画面はそのトークンを付けて `POST /api/discord/rooms` を呼ぶ。サーバーは、トークンでユーザーを確かめ、Bot のトークンでアクティビティのインスタンスを読み、そのユーザーがインスタンスにいることを確かめてから、部屋に入れる。ユーザーが言ってきたインスタンス ID だけでは信じない。
- **ユーザーは `GET /oauth2/@me` で確かめ、このアプリに出したトークンか（`application.id`）も見る**（`authorizedUserOf`）。`GET /users/@me` は使わない。ほかのアプリが受け取ったトークンでも同じ人の情報が返るので、そのアプリの運営者が、その人になりすまして部屋に入れてしまうため。
- **部屋の ID:** Discord の部屋は、`d` と 32 桁の 16 進数（`DiscordRoomIdSchema`）。台帳（`RoomRegistry`）の `discord_instances` が、インスタンス ID と部屋の ID の対応を持つ。推測できない ID なので、Web 版から入ったり、部屋があるかを確かめたりはできない（`POST /api/rooms/:roomId/players` は 6 桁の ID だけを受け付ける）。後片付けで部屋の ID を解放したら、対応も消す（次に開いたら新しい部屋になる）。
- **アクティビティを閉じた人は、アクティビティのインスタンスを読んで見つけ、「退出」と同じ後始末（`removeFromRoom`）で外す**（`room.ts` の `leaveClosedActivity`）。接続が切れた人がいるあいだだけ、Alarm で聞く。切れてから 2・5・10 秒後と、そのあとは 30 秒ごと（`cleanup.ts` の `activityCheckTime`。値は `src/roomConfig.ts` の `DISCORD_LEAVE_CHECK_DELAYS_MS`・`DISCORD_LEAVE_CHECK_INTERVAL_MS` で、仮）。
  - インスタンスの `users` にいなければ閉じている。インスタンスがなければ（404）、全員が閉じている。確かめられなかったときは外さず、次に聞くときを待つ。
  - Discord の返事を待つあいだに、戻ってきた人や開き直した人（`away_since` が変わった人）は外さない。
  - 接続が閉じたときのコードでは見分けない。電波が切れたのか、閉じたのかが、はっきり分からないため。
- **参加者は Discord のユーザー ID で見分ける。** 同じ人が開き直したら、同じ参加者に戻し、トークンを返し直す（画面はトークンをブラウザに保存しない）。
- **Bot がサーバーに入っているかは、Bot のトークンでサーバーを読んで確かめる**（`fetchBotInGuild`。403・404 なら入っていない）。入っていれば、続けて、アクティビティを開いたチャンネルでの権限を確かめる（`fetchBotPermissions`）。どちらも `room.ts` の `refreshBot` から呼ぶ。人が入ったときと、画面から `checkDiscordBot` が届いたとき（「アプリをサーバーに追加」を押したあとなど）に、待機中だけ確かめる。Discord の API に送りすぎないよう、部屋ごとに一定の間隔をあける（`src/roomConfig.ts` の `DISCORD_BOT_CHECK_INTERVAL_MS`。最後に確かめた時刻はメモリに置く）。`checkDiscordBot` は画面が自動で送るので、観戦している人からも受け付け、どんなときもエラーは返さない（何もしていないのに、画面にエラーが出ないように）。
- **Bot の権限は、Discord が計算したもの（`GET /channels/:id/permissions/member/:id`）を使い、ロールやチャンネルごとの設定から自分で計算しない。** この API は、チャンネルが見えないとき・VC に接続できないときは 403 を返すので、チャンネルを読めるか（`GET /channels/:id`）で、どちらなのかを見分ける（`deniedBotPermissionsOf`）。確かめられなかったときは前の結果のままにする。送るかどうかは、画面もサーバーも `packages/shared` の `postsToDiscordChannel` で決める。
- **VC のチャットへの送信は、ホストの画面から届いた画像で行う。** ふりかえりに進むと、ホストの画面が写真ごとに虫眼鏡を重ねた画像を作り、`POST /api/rooms/:roomId/result-images`（multipart。名前を投稿 ID にした JPEG を写真の数だけと、名前を `summary`（`RESULT_SUMMARY_FIELD`）にしたまとめ画像）で送ってくる。Worker は、本文を読む前に送ってよい人か（`checkResultPost`）を、読んだあとに JPEG か・大きさを確かめ、部屋の Durable Object の `claimResultPost` で、ホストか・`result` か・オンか・まだ送っていないか（`room.result_posted`。フェーズが変わると戻す）・ゲームに出た写真とちょうど同じかを確かめてから送る。Embed に入れる文（名前・コメントなど）は Durable Object が SQLite から読んで返し、画面から届いた文は使わない。画像は R2 に保存しない。写真ごとの Embed のメッセージを送り終わってから、まとめ画像を次のメッセージで送る（`buildSummaryMessage`。届く順番を守るため、1 つのリクエストの中で順に送る。Embed を送れなかったら、まとめ画像も送らない）。まとめ画像がなければ、Embed だけを送る。
- **視点カードの画像を DM に送るのは `POST /api/rooms/:roomId/dm-image`（本文は JPEG）。** 送る相手は、トークンの参加者か観戦している人の、Discord のユーザー ID だけで、画面からは選べない（ほかの人に送れないように）。ふりかえりのあいだだけ受け付け、本文を読む前に `room.ts` の `checkDmImage` で確かめる。画像は保存しない。
  - Bot が DM を送れるのは、同じサーバーにいる人だけ。Bot のトークンだけで送れ、スコープや権限は足さなくてよい。
  - 送れなかった理由は、Discord のエラーの番号で見分ける（`discord.ts` の `dmRefusalOf`）。50278 は同じサーバーにいない、50007 はその人が受け取らない設定にしている（同じサーバーにいないときにも返ることがあるので、Bot がサーバーにいないと分かっていれば、そちらの理由にする）。
- **視点カードの画像を、Discord の外のブラウザで開くのは `POST /api/rooms/:roomId/card-link`（本文は JPEG。試作）。** 本文を読む前に、DM と同じ `checkDmImage` で確かめる（回数の制限も同じ）。画像は、頼んだ本人の Discord のアクセストークン（`X-Discord-Token`。部屋に入るときと同じもの。保存しない）で、アクティビティ用の API（`POST /applications/:id/attachment`）に送り、返ってきた一時的な CDN の URL を返す（`discord.ts` の `uploadActivityAttachment`）。Bot のトークンは使わないので、Bot がサーバーにいなくても使える。画像は保存しない。
- **VC のチャットへの送信は、ゲームを止めない。** 失敗したらログに出すだけで、もう一度は送らない。メンションは送らない（`allowed_mentions: { parse: [] }`）。名前やコメントの Markdown は打ち消してから入れる。

## 利用状況の統計（TelemetryDeck。決定）

決まりごと（いつ・何を送るか）はルートの `CLAUDE.md` の「利用状況の統計」にある。コードは `src/telemetry.ts` と、`src/room.ts` の `recordGame`。

- **秘密情報 `TELEMETRY_HASH_KEY` があるときだけ送る。** 本番にだけ `wrangler secret` で置く（`docs/setup.md` の「利用状況の統計」）。手元の `.dev.vars` には書かない（試しに遊んだ分が、本番の数に混ざるため）。
- **人を見分ける ID は、この鍵を使ったハッシュ（HMAC-SHA256）にする。** Discord のユーザー ID は数字なので、ただのハッシュだと、全部の数字を試して元の ID を探せてしまうため。鍵を変えると、同じ人が別の人として数えられる。
- 送るイベント（`Game.edition`・`Game.mode`・`Game.playerCount` を付ける）:
  - `Game.started`: ゲームが始まったとき（「もう一度」も）に 1 件
  - `Game.played`: 同じとき、参加している人ごとに 1 件
  - `Game.finished`: 写真を見終わってふりかえりに進んだときに 1 件（写真が 1 枚も出なかったゲームでは送らない）
- **ゲームに 1 件のイベントは、ホストの分として送る。** 部屋を 1 人の利用者として送ると、TelemetryDeck の利用者の数が、実際より多くなるため。
- **端末の情報は、画面が `hello` に付けて送り、接続の attachment に入れておく**（SQLite には保存しない）。TelemetryDeck に用意されている項目の名前（`TelemetryDeck.Device.platform` など）に直して送る（`deviceParameters`）。サーバー（Worker）から送ると、TelemetryDeck は端末の種類などを自分では調べないため。
- 送るのは `ctx.waitUntil` で裏で行い、失敗したらログに出すだけで、送り直さない。

## Durable Objects の注意点

- WebSocket は `ws.accept()` ではなく `ctx.acceptWebSocket()` で受け付ける。`ws.accept()` だと Hibernation が効かない。
- `serializeAttachment` に入れられるのは 2KB まで。参加者 ID（`hello` が届くまでは、つないだ時刻）と、統計に使う端末の情報くらいの小さいデータだけにし、それ以外は SQLite に置く。
- Alarm は 1 つの Durable Object に 1 つだけで、`setAlarm` すると前の予定が上書きされる。フェーズの終了時刻は SQLite にも保存しておき、Alarm が動いたときはそれを見て処理する。
