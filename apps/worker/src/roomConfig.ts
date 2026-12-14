// 部屋の仮の設定。CLAUDE.md の「部屋の設計」で未決の項目（Issue #36）。決まったらここを直す。

/**
 * ルーム ID を予約しておく時間。これを過ぎたルーム ID は、ほかの部屋に使い回せる。
 * ふだんは部屋の後片付けでルーム ID を解放するので、これは後片付けが動かなかったときの保険。
 */
export const ROOM_ID_RESERVATION_MS = 24 * 60 * 60 * 1000;

/** 空いているルーム ID を探すときに、何回まで乱数を引き直すか */
export const ROOM_ID_MAX_ATTEMPTS = 20;

// 仮: 制限時間（CLAUDE.md の「フェーズの進め方」）。実際に遊んで調整する。
// アイデアハックでは使わない（制限時間を設けない）

/** posting の制限時間。お題の演出を出すときは、演出のぶんを足す（game.ts の postingDeadline） */
export const POSTING_TIME_LIMIT_MS = 3 * 60 * 1000;

/** commenting の制限時間の、写真 1 枚あたりの時間（2 枚なら 4 分、3 枚なら 6 分） */
export const COMMENTING_TIME_LIMIT_PER_PHOTO_MS = 2 * 60 * 1000;

// 部屋の後片付け（apps/worker/CLAUDE.md の「後片付け」）

/** result になってから、部屋を片付けるまでの時間 */
export const RESULT_CLEANUP_DELAY_MS = 60 * 60 * 1000;

/** ゲームの途中で、部屋の全員の接続が切れてから、部屋を片付けるまでの時間 */
export const EMPTY_ROOM_CLEANUP_DELAY_MS = 30 * 60 * 1000;

/** 待機中に、部屋の全員の接続が切れてから、部屋を片付けるまでの時間 */
export const EMPTY_LOBBY_CLEANUP_DELAY_MS = 15 * 60 * 1000;

/**
 * 待機とふりかえりで、接続が切れた人を退出したことにするまでの時間（CLAUDE.md の「退出」）。
 * 電波が一瞬切れたときや、デプロイで全員の接続が切れたときに、つなぎ直せば続けられるようにする
 */
export const DISCONNECT_LEAVE_DELAY_MS = 15 * 1000;

// Discord Activity（apps/worker/CLAUDE.md の「Discord Activity」）

/**
 * 仮: 接続が切れた人が、まだアクティビティを開いているかを Discord に聞く時刻（接続が切れてからの時間）。
 * 閉じてから Discord の一覧に反映されるまでに間があるかもしれないので、はじめのうちは何度か聞く
 */
export const DISCORD_LEAVE_CHECK_DELAYS_MS = [2_000, 5_000, 10_000];

/** 仮: 上のあとも接続が切れたままで、アクティビティは開いているときに、聞き直す間隔（あとから閉じることがあるため） */
export const DISCORD_LEAVE_CHECK_INTERVAL_MS = 30 * 1000;

/**
 * 仮: Bot がサーバーに入っているかを、部屋ごとに確かめ直す間隔の下限。
 * 画面は「アプリを追加」を押したあと、しばらく確かめ直しを頼むので、Discord の API に送りすぎないようにする
 */
export const DISCORD_BOT_CHECK_INTERVAL_MS = 5 * 1000;

// 仮: 送りすぎの制限。画面からふつうに送る量では届かない大きさにし、ツールなどで大量に送られたときだけ止める。
// 参加者ごとの回数は、部屋の Durable Object のメモリで数える。IP アドレスごとの回数は wrangler.jsonc の ratelimits にある

/** 1 人が 1 分に写真をアップロードできる回数（選び直しや切り抜き直しのたびに送る） */
export const PHOTO_UPLOAD_LIMIT_PER_MINUTE = 20;

/** 1 人が 1 分に、VC のチャットに送る画像を送れる回数（ふつうは 1 回の結果で 1 回だけ） */
export const RESULT_IMAGES_LIMIT_PER_MINUTE = 3;

/** 1 人が 1 分に、自分の DM に画像を送れる回数（8 枚を 1 枚ずつと、まとめた画像を続けて送っても足りる） */
export const DM_IMAGES_LIMIT_PER_MINUTE = 12;

/**
 * 1 人が WebSocket で、MESSAGE_WINDOW_MS のあいだに送れるメッセージの数。超えたら接続を閉じる。
 * 電波が悪くて、たまっていたリアクションの連打（画面でも 1 秒に 10 回まで）がまとめて届いても閉じないよう、長めの時間で数える
 */
export const MESSAGE_LIMIT = 200;
export const MESSAGE_WINDOW_MS = 10 * 1000;

/** WebSocket の 1 つのメッセージの長さの上限（文字）。画面から送るものは、長くても数百文字 */
export const MESSAGE_MAX_LENGTH = 4 * 1024;

/**
 * つないだだけで、まだ hello を送っていない接続を、1 つの部屋で何本まで持つか。超えたら古いものから閉じる
 * （画面は、つないだらすぐ hello を送る。デプロイのあとに全員が一度につなぎ直しても足りる数にする）
 */
export const PENDING_CONNECTIONS_MAX = 100;

/** API の JSON の本文の大きさの上限（バイト）。受け取るのは、名前・Discord の認可のコード・インスタンスの ID だけ */
export const JSON_BODY_MAX_BYTES = 4 * 1024;
