import { PHOTO_MAX_LONG_SIDE } from "@repo/shared";
import type { PercentCrop } from "react-image-crop";
import { PHOTO_MIME_TYPE, PHOTO_QUALITY } from "./photoConfig";

/** 処理したあとの写真。blob をサーバーに送り、url をプレビューに使う */
export type ProcessedPhoto = {
  blob: Blob;
  /** blob の object URL。いらなくなったら URL.revokeObjectURL で解放する */
  url: string;
  width: number;
  height: number;
};

/** 選んだファイルを画像として読み込む。読み込めない形式（PC の Chrome での HEIC など）は例外を投げる */
export async function loadImage(
  file: File,
): Promise<{ image: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { image, url };
}

/**
 * 写真を切り抜き、縮小して再エンコードする。
 * canvas に描き直してから書き出すので、位置情報（GPS）などの EXIF は残らない。
 * crop が null なら写真全体を使う。
 */
export async function processPhoto(
  image: HTMLImageElement,
  crop: PercentCrop | null,
): Promise<ProcessedPhoto> {
  // naturalWidth/Height は、EXIF の向き（縦・横）を反映したあとの大きさ
  const nw = image.naturalWidth;
  const nh = image.naturalHeight;
  const c = crop ?? { x: 0, y: 0, width: 100, height: 100 };
  const sx = Math.round((c.x / 100) * nw);
  const sy = Math.round((c.y / 100) * nh);
  const sw = Math.max(1, Math.min(nw - sx, Math.round((c.width / 100) * nw)));
  const sh = Math.max(1, Math.min(nh - sy, Math.round((c.height / 100) * nh)));

  const scale = Math.min(1, PHOTO_MAX_LONG_SIDE / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas が使えません");
  // 透明な部分（PNG など）が JPEG で黒くならないように、白で塗っておく
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("画像を書き出せませんでした"))),
      PHOTO_MIME_TYPE,
      PHOTO_QUALITY,
    );
  });
  return { blob, url: URL.createObjectURL(blob), width, height };
}

/**
 * JPEG に EXIF・XMP（APP1 セグメント）が入っているかを調べる（動作確認用）。
 * 位置情報（GPS）は EXIF か XMP に入る。JPEG でなければ null を返す。
 */
export async function hasJpegMetadata(blob: Blob): Promise<boolean | null> {
  const bytes = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return false;
    const marker = bytes[i + 1] ?? 0;
    // SOS（画像データの始まり）より後ろにはメタデータはない
    if (marker === 0xda) return false;
    if (marker === 0xe1) return true;
    const length = ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    i += 2 + length;
  }
  return false;
}
