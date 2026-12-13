// 写真の縮小・再エンコードの設定。
// 仮の値: 写真のサイズ上限は CLAUDE.md で未決。決まったらここを直す。
// 縮小後の長い辺の上限は、サーバーでも確かめるので、packages/shared の PHOTO_MAX_LONG_SIDE にある。

/** 再エンコードするファイル形式（仮）。Safari は canvas から WebP を作れないので JPEG にしている */
export const PHOTO_MIME_TYPE = "image/jpeg";

/** JPEG の画質（0〜1、仮） */
export const PHOTO_QUALITY = 0.85;

/**
 * HEIC/HEIF を JPEG に変換するときの画質（0〜1、仮）。
 * 変換したあと processPhoto でもう一度縮小・再エンコードするので、画質の劣化が重ならないよう高めにしている
 */
export const HEIC_CONVERT_QUALITY = 0.92;

/** 切り抜き枠の最小の大きさ（画面上のピクセル数） */
export const CROP_MIN_SIZE = 48;
