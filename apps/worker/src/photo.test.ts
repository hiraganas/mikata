import {
  DISCORD_ROOM_CAPACITY,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_LONG_SIDE,
  type Phase,
  PhaseSchema,
  RESULT_SUMMARY_FIELD,
  RESULT_SUMMARY_MAX_BYTES,
} from "@repo/shared";
import { describe, expect, it } from "vitest";
import {
  canViewPhoto,
  fitsPhotoSize,
  jpegSize,
  newPhotoKey,
  readBodyUpTo,
  readResultImages,
} from "./photo";

/** chunks を 1 つずつ流す本文 */
function streamOf(...chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
}

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
/** 中身がない APP0（JFIF）の区切り。長さは 4 */
const APP0 = [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
/** 大きさの区切り（SOF）。marker は、ふつうの JPEG なら C0、プログレッシブなら C2 */
const sof = (width: number, height: number, marker = 0xc0) => [
  ...[0xff, marker, 0x00, 0x0b, 0x08],
  ...[height >> 8, height & 0xff, width >> 8, width & 0xff],
  ...[0x01, 0x01, 0x11, 0x00],
];

describe("jpegSize", () => {
  const sizeOf = (...parts: number[][]) =>
    jpegSize(new Uint8Array(parts.flat()));

  it("縦横の大きさを読む", () => {
    expect(sizeOf(SOI, APP0, sof(1600, 1200), EOI)).toEqual({
      width: 1600,
      height: 1200,
    });
  });

  it("プログレッシブや、区切りの前に 0xFF が続くものも読む", () => {
    expect(sizeOf(SOI, sof(3, 4, 0xc2))).toEqual({ width: 3, height: 4 });
    expect(sizeOf(SOI, [0xff, 0xff], sof(3, 4))).toEqual({
      width: 3,
      height: 4,
    });
  });

  it("DHT（C4）は大きさの区切りではないので、飛ばして先を読む", () => {
    const dht = [0xff, 0xc4, 0x00, 0x09, 0x00, 0xff, 0xff, 0xff, 0xff, 0x00, 0];
    expect(sizeOf(SOI, dht, sof(3, 4))).toEqual({ width: 3, height: 4 });
  });

  it("PNG・GIF・空のファイルは null", () => {
    expect(sizeOf([0x89, 0x50, 0x4e, 0x47])).toBeNull();
    expect(sizeOf([0x47, 0x49, 0x46, 0x38])).toBeNull();
    expect(sizeOf([])).toBeNull();
  });

  it("先頭だけ JPEG に見せかけたものや、途中で切れたものは null", () => {
    const html = [...new TextEncoder().encode("<script>alert(1)</script>")];
    expect(sizeOf(SOI)).toBeNull();
    expect(sizeOf(SOI, [0xff], html)).toBeNull();
    expect(sizeOf(SOI, html)).toBeNull();
    expect(sizeOf(SOI, APP0)).toBeNull();
    expect(sizeOf(SOI, APP0, sof(3, 4).slice(0, 7))).toBeNull();
    // 長さが足りない区切り（0 のままだと、同じところを読み続けてしまう）
    expect(sizeOf(SOI, [0xff, 0xe0, 0x00, 0x00], sof(3, 4))).toBeNull();
  });

  it("大きさより先に画像のデータか終わりが来るもの・大きさが 0 のものは null", () => {
    expect(sizeOf(SOI, [0xff, 0xda, 0x00, 0x02], sof(3, 4))).toBeNull();
    expect(sizeOf(SOI, EOI, sof(3, 4))).toBeNull();
    expect(sizeOf(SOI, sof(0, 4))).toBeNull();
    expect(sizeOf(SOI, sof(3, 0))).toBeNull();
  });
});

describe("fitsPhotoSize", () => {
  it("長い辺が上限までなら受け付ける（縦長でも横長でも）", () => {
    const max = PHOTO_MAX_LONG_SIDE;
    expect(fitsPhotoSize({ width: max, height: 1 })).toBe(true);
    expect(fitsPhotoSize({ width: 1, height: max })).toBe(true);
    expect(fitsPhotoSize({ width: max + 1, height: 1 })).toBe(false);
    expect(fitsPhotoSize({ width: 1, height: max + 1 })).toBe(false);
  });
});

describe("readBodyUpTo", () => {
  it("上限までなら、分かれて届いた本文をつなげて返す", async () => {
    const body = await readBodyUpTo(streamOf([1, 2], [3], [4, 5]), 5);
    expect(body).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
  });

  it("上限を 1 バイトでも超えたら null", async () => {
    expect(await readBodyUpTo(streamOf([1, 2], [3], [4, 5, 6]), 5)).toBe(null);
  });

  it("本文がなければ空", async () => {
    expect(await readBodyUpTo(null, 5)).toEqual(new Uint8Array());
  });
});

describe("newPhotoKey", () => {
  it("部屋ごとに分かれ、毎回違うキーになる", () => {
    const a = newPhotoKey("room-object-id");
    const b = newPhotoKey("room-object-id");
    expect(a).toMatch(/^rooms\/room-object-id\/[0-9a-f-]+\.jpg$/);
    expect(a).not.toBe(b);
  });
});

describe("canViewPhoto", () => {
  const finished = { authorId: "p1", reason: "理由" };
  const photoOnly = { authorId: "p1", reason: null };
  const allPhases = PhaseSchema.options;
  const before: Phase[] = ["lobby", "posting"];
  const after: Phase[] = ["commenting", "reveal", "result"];

  it("自分の写真は、どのフェーズでも見られる", () => {
    for (const phase of allPhases) {
      expect(canViewPhoto(phase, "p1", finished)).toBe(true);
      expect(canViewPhoto(phase, "p1", photoOnly)).toBe(true);
    }
  });

  it("ほかの人の写真は、posting までは見られない", () => {
    for (const phase of before) {
      expect(canViewPhoto(phase, "p2", finished)).toBe(false);
    }
  });

  it("ほかの人の写真は、commenting から見られる", () => {
    for (const phase of after) {
      expect(canViewPhoto(phase, "p2", finished)).toBe(true);
    }
  });

  it("撮った理由まで投稿していない写真は、ほかの人には見せない", () => {
    for (const phase of allPhases) {
      expect(canViewPhoto(phase, "p2", photoOnly)).toBe(false);
    }
  });

  it("観戦している人は、reveal からほかの人の写真を見られる（commenting では見られない）", () => {
    for (const phase of ["lobby", "posting", "commenting"] as const) {
      expect(canViewPhoto(phase, "w1", finished, true)).toBe(false);
    }
    for (const phase of ["reveal", "result"] as const) {
      expect(canViewPhoto(phase, "w1", finished, true)).toBe(true);
      expect(canViewPhoto(phase, "w1", photoOnly, true)).toBe(false);
    }
  });
});

describe("readResultImages", () => {
  /** size バイトの JPEG（大きさの区切りのあとは 0） */
  const jpeg = (size = 32, width = 4, height = 3) => {
    const bytes = new Uint8Array(size);
    bytes.set([...SOI, ...sof(width, height)]);
    return new Blob([bytes], { type: "image/jpeg" });
  };
  const formOf = (...entries: [string, Blob | string][]) => {
    const form = new FormData();
    for (const [name, value] of entries) {
      if (typeof value === "string") form.append(name, value);
      else form.append(name, value, `${name}.jpg`);
    }
    return form;
  };

  it("投稿 ID ごとの JPEG を読む", async () => {
    const images = await readResultImages(
      formOf(["post-a", jpeg()], ["post-b", jpeg(40)]),
    );
    expect([...(images?.photos.keys() ?? [])]).toEqual(["post-a", "post-b"]);
    expect(images?.photos.get("post-b")?.byteLength).toBe(40);
    expect(images?.summary).toBeNull();
  });

  it("まとめ画像は、写真とは分けて読む", async () => {
    const images = await readResultImages(
      formOf(["post-a", jpeg()], [RESULT_SUMMARY_FIELD, jpeg(40)]),
    );
    expect([...(images?.photos.keys() ?? [])]).toEqual(["post-a"]);
    expect(images?.summary?.byteLength).toBe(40);
  });

  it("縦横の上限は写真だけに付ける（まとめ画像は、写真を並べるので縦に長い）", async () => {
    const tall = jpeg(32, 10, PHOTO_MAX_LONG_SIDE + 1);
    expect(await readResultImages(formOf(["post-a", tall]))).toBeNull();
    const images = await readResultImages(
      formOf(["post-a", jpeg()], [RESULT_SUMMARY_FIELD, tall]),
    );
    expect(images?.summary?.byteLength).toBe(32);
  });

  it("まとめ画像が、2 つある・大きすぎる・JPEG でない・写真がないなら、全部を断る", async () => {
    const summary = (value: Blob): [string, Blob] => [
      RESULT_SUMMARY_FIELD,
      value,
    ];
    expect(
      await readResultImages(
        formOf(["post-a", jpeg()], summary(jpeg()), summary(jpeg())),
      ),
    ).toBeNull();
    expect(
      await readResultImages(
        formOf(["post-a", jpeg()], summary(jpeg(RESULT_SUMMARY_MAX_BYTES + 1))),
      ),
    ).toBeNull();
    expect(
      await readResultImages(
        formOf(["post-a", jpeg()], summary(new Blob(["png"]))),
      ),
    ).toBeNull();
    expect(await readResultImages(formOf(summary(jpeg())))).toBeNull();
  });

  it("JPEG でない・ファイルでない・名前が空・同じ名前が 2 つなら、全部を断る", async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]);
    expect(
      await readResultImages(formOf(["post-a", jpeg()], ["post-b", png])),
    ).toBeNull();
    expect(await readResultImages(formOf(["post-a", "文字"]))).toBeNull();
    expect(await readResultImages(formOf(["", jpeg()]))).toBeNull();
    expect(
      await readResultImages(formOf(["post-a", jpeg()], ["post-a", jpeg()])),
    ).toBeNull();
  });

  it("大きすぎる画像があれば断る", async () => {
    expect(
      await readResultImages(formOf(["post-a", jpeg(PHOTO_MAX_BYTES + 1)])),
    ).toBeNull();
  });

  it("空か、1 部屋の人数より多ければ断る", async () => {
    expect(await readResultImages(new FormData())).toBeNull();
    const many = Array.from(
      { length: DISCORD_ROOM_CAPACITY + 1 },
      (_, i): [string, Blob] => [`post-${i}`, jpeg()],
    );
    expect(await readResultImages(formOf(...many))).toBeNull();
  });
});
