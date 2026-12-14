import type { CommentPoint } from "@repo/shared";
import logoUrl from "../assets/logo.webp";
import {
  type AvatarImage,
  canvasToJpeg,
  createCanvas,
  drawAvatar,
  drawLoadedMagnifiers,
  loadAvatar,
  loadImage,
  loadMagnifiers,
  type MagnifierMark,
  magnifiersBounds,
} from "../photo/drawImage";

// 視点カード（結果画面で保存する画像と、Discord の VC のチャットに送るまとめ画像）を描く。写真 1 枚ごとに、写真（虫眼鏡つき）・撮った人・本人のコメント・
// みんなのコメント（書いた人つき）を、結果画面のカードと同じ並びで 1 枚にする。
// 全部まとめるときは、カードを横 2 列に並べた 1 枚の画像にする。
// 画像は端末の中で作る。サーバーに送るのは、Discord の VC のチャットに送るときだけ（ルートの CLAUDE.md の「判断の基準」）

/** カードに載せる人（撮った人・コメントを書いた人） */
export type CardPerson = {
  name: string;
  avatar: number;
  avatarUrl: string | null;
};

/** カードに載せるコメント */
export type CardComment = CardPerson & {
  text: string;
  /** 写真の一部分へのコメントなら、虫眼鏡を置いた場所 */
  point: CommentPoint | null;
  /** 写真の上に虫眼鏡を描くか（結果画面の目のボタンで隠したものは描かない） */
  showMagnifier: boolean;
  /** ついた「！」の数。「！」のないモードでは null で、描かない */
  exclamations: number | null;
  /** カードに敷くオレンジの濃さ（exclaim.ts の exclaimTint） */
  tint: number;
  /** その写真の中で「！」が一番多いか。オレンジの枠にする */
  top: boolean;
};

/** カード 1 枚ぶん（写真 1 枚ぶん） */
export type CardPhoto = {
  /** 写真の object URL（RoomPhoto の loadRoomPhoto） */
  photoUrl: string;
  author: CardPerson;
  reason: string;
  comments: readonly CardComment[];
};

// ---- 大きさ（画面の px と同じ単位。書き出すときに SCALE 倍する） ----

/** 書き出すときの倍率。文字をくっきりさせるため、画面の 2 倍の大きさで描く */
const SCALE = 2;
const FONT_FAMILY = '"Zen Maru Gothic", system-ui, sans-serif';
/** 行の高さ（文字の大きさに対する倍率。画面と同じ） */
const LINE_HEIGHT = 1.55;
/** 画像のまわりの余白 */
const PAGE_PADDING = 16;
/** カードの幅（スマホの結果画面のカードくらい） */
const CARD_WIDTH = 360;
/** カードの内側の余白と角丸（.card と同じ） */
const CARD_PADDING = 12;
const CARD_RADIUS = 16;
/** カードの中に置くもの（写真・本人のコメント・コメントのカード）の角丸 */
const INNER_RADIUS = 6;
const INNER_WIDTH = CARD_WIDTH - CARD_PADDING * 2;
/** カードどうしの間 */
const CARD_GAP = 16;
/** 1 枚だけのときの、写真の枠の高さの上限（幅に対する割合）。縦に長い写真は、この高さに収めて真ん中に置く */
const PHOTO_MAX_HEIGHT_RATIO = 4 / 3;
/**
 * 並べるときの、写真の枠の高さ（幅に対する割合）。どのカードも 4:3 の枠にして、横に並んだカードの写真の高さをそろえる
 * （結果画面の PC の表示と同じ。4:3 の写真がすき間なく収まる）
 */
const GRID_PHOTO_HEIGHT_RATIO = 3 / 4;
/** 上のロゴの高さ */
const LOGO_HEIGHT = 28;
/** 撮った人のアバターの大きさ */
const AUTHOR_AVATAR_SIZE = 28;
/** コメントの文字の大きさと、名前の行の高さ（CommentCard.css と同じ） */
const COMMENT_FONT_SIZE = 14;
const COMMENT_WHO_HEIGHT = 17;
/** コメントのアバターは、名前の行とコメント 1 行を合わせた高さ（CommentCard.css と同じ） */
const COMMENT_AVATAR_SIZE =
  COMMENT_WHO_HEIGHT + COMMENT_FONT_SIZE * LINE_HEIGHT;
const COMMENT_PADDING = 10;
/** 右端の「！」の幅・しるしの大きさ・しるしと数の間・数の文字の大きさ（CommentCard.css の .comment-exclamations と同じ） */
const EXCLAMATION_WIDTH = 24;
const EXCLAMATION_MARK_SIZE = 22;
const EXCLAMATION_GAP = 3;
const EXCLAMATION_COUNT_SIZE = 13;
/** 書き出す JPEG の画質 */
const CARD_QUALITY = 0.92;

/** 色。画面と同じ色にするため、src/styles.css の :root の変数から読む */
type Colors = {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  disabled: string;
  onAccent: string;
  teal: string;
  tealSoft: string;
  photoBg: string;
};

function readColors(): Colors {
  const style = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--bg", "#f4f6ea"),
    surface: v("--surface", "#ffffff"),
    ink: v("--ink", "#1f1d1a"),
    muted: v("--muted", "#616264"),
    line: v("--line", "#e2e0da"),
    accent: v("--accent", "#f98f1f"),
    disabled: v("--disabled", "#dfe2d3"),
    onAccent: v("--on-accent", "#ffffff"),
    teal: v("--teal", "#137a8b"),
    tealSoft: v("--teal-soft", "#e3f1f3"),
    photoBg: v("--photo-bg", "#ebe7df"),
  };
}

function setFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight: 400 | 700,
) {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
}

/** 文字（絵文字なども 1 文字として）に分ける */
function graphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/** 幅に収まるよう、1 文字ずつ折り返す（いまの文字の大きさで測る） */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const char of graphemes(text)) {
    if (char === "\n") {
      lines.push(line);
      line = "";
      continue;
    }
    if (line && ctx.measureText(line + char).width > maxWidth) {
      lines.push(line);
      line = char;
    } else {
      line += char;
    }
  }
  lines.push(line);
  return lines;
}

/** 行を上から順に描く。top は 1 行目の上の端 */
function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  x: number,
  top: number,
  lineHeight: number,
) {
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => {
    ctx.fillText(line, x, top + lineHeight * (i + 0.5));
  });
}

/** 「一部分」のしるしの虫眼鏡（Lucide の Search と同じ形）を描く */
function drawSearchIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  const k = size / 24;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * k;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(x + 11 * k, y + 11 * k, 8 * k, 0, Math.PI * 2);
  ctx.moveTo(x + 21 * k, y + 21 * k);
  ctx.lineTo(x + 16.65 * k, y + 16.65 * k);
  ctx.stroke();
  ctx.restore();
}

// ---- カード 1 枚の大きさを測って描く ----

/** 描く前に読み込み・折り返しを済ませたカード */
type PreparedCard = {
  data: CardPhoto;
  photo: HTMLImageElement;
  /** 写真の枠の高さ */
  frameHeight: number;
  author: AvatarImage;
  reasonLines: string[];
  comments: { data: CardComment; avatar: AvatarImage; lines: string[] }[];
  /** カードの高さ */
  height: number;
};

/** 本人のコメントの枠の中の余白と、見出し（「本人のコメント」）の行の高さ */
const REASON_PADDING_X = 12;
const REASON_PADDING_Y = 10;
const REASON_LABEL_HEIGHT = 11 * LINE_HEIGHT;
/** 本人のコメントと撮った人の文字の大きさ（画面のふつうの文字と同じ） */
const BODY_FONT_SIZE = 16;
const REASON_LINE_HEIGHT = BODY_FONT_SIZE * LINE_HEIGHT;
const COMMENT_LINE_HEIGHT = COMMENT_FONT_SIZE * LINE_HEIGHT;
const NO_COMMENTS_HEIGHT = 12 * LINE_HEIGHT;
/** コメントの文を置ける幅（アバターの右） */
const COMMENT_TEXT_WIDTH =
  INNER_WIDTH - COMMENT_PADDING * 2 - COMMENT_AVATAR_SIZE - 8;

const reasonHeight = (lines: number) =>
  REASON_PADDING_Y * 2 + REASON_LABEL_HEIGHT + lines * REASON_LINE_HEIGHT;

const commentHeight = (lines: number) =>
  COMMENT_PADDING * 2 +
  Math.max(
    COMMENT_AVATAR_SIZE,
    COMMENT_WHO_HEIGHT + lines * COMMENT_LINE_HEIGHT,
  );

async function prepareCard(
  ctx: CanvasRenderingContext2D,
  data: CardPhoto,
  grid: boolean,
): Promise<PreparedCard> {
  const [photo, author, ...commentAvatars] = await Promise.all([
    loadImage(data.photoUrl),
    loadAvatar(data.author.avatar, data.author.avatarUrl),
    ...data.comments.map((c) => loadAvatar(c.avatar, c.avatarUrl)),
  ]);
  const ratio = photo.naturalWidth / photo.naturalHeight || 1;
  const frameHeight = grid
    ? INNER_WIDTH * GRID_PHOTO_HEIGHT_RATIO
    : Math.min(INNER_WIDTH / ratio, INNER_WIDTH * PHOTO_MAX_HEIGHT_RATIO);
  setFont(ctx, BODY_FONT_SIZE, 700);
  const reasonLines = wrapText(
    ctx,
    data.reason,
    INNER_WIDTH - REASON_PADDING_X * 2,
  );
  setFont(ctx, COMMENT_FONT_SIZE, 400);
  const comments = data.comments.map((c, i) => ({
    data: c,
    avatar: commentAvatars[i] as AvatarImage,
    // 右端に「！」の数を描くぶん、文の幅を狭くする
    lines: wrapText(
      ctx,
      c.text,
      COMMENT_TEXT_WIDTH -
        (c.exclamations !== null ? EXCLAMATION_WIDTH + 8 : 0),
    ),
  }));
  const commentsHeight =
    comments.length === 0
      ? NO_COMMENTS_HEIGHT
      : comments.reduce((sum, c) => sum + commentHeight(c.lines.length), 0) +
        6 * (comments.length - 1);
  const height =
    CARD_PADDING +
    frameHeight +
    10 +
    AUTHOR_AVATAR_SIZE +
    8 +
    reasonHeight(reasonLines.length) +
    8 +
    commentsHeight +
    CARD_PADDING;
  return {
    data,
    photo,
    frameHeight,
    author,
    reasonLines,
    comments,
    height,
  };
}

/** カードを描く。height はカードの高さ（横に並べたとき、同じ行のカードの高さをそろえる） */
async function drawCard(
  ctx: CanvasRenderingContext2D,
  card: PreparedCard,
  colors: Colors,
  left: number,
  top: number,
  height: number,
) {
  // 枠
  ctx.beginPath();
  ctx.roundRect(left + 0.5, top + 0.5, CARD_WIDTH - 1, height - 1, CARD_RADIUS);
  ctx.fillStyle = colors.surface;
  ctx.fill();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  const x = left + CARD_PADDING;
  let y = top + CARD_PADDING;

  // 写真（切り取らず、枠の真ん中に置く）と虫眼鏡
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, INNER_WIDTH, card.frameHeight, INNER_RADIUS);
  ctx.clip();
  ctx.fillStyle = colors.photoBg;
  ctx.fillRect(x, y, INNER_WIDTH, card.frameHeight);
  const ratio = card.photo.naturalWidth / card.photo.naturalHeight || 1;
  const photoWidth = Math.min(INNER_WIDTH, card.frameHeight * ratio);
  const photoHeight = photoWidth / ratio;
  const marks: MagnifierMark[] = card.data.comments.flatMap((c) =>
    c.point && c.showMagnifier
      ? [{ point: c.point, avatar: c.avatar, avatarUrl: c.avatarUrl }]
      : [],
  );
  const loaded = await loadMagnifiers(marks);
  // 写真からはみ出した虫眼鏡の絵まで、全部が枠に収まるようにする（画面の fitMagnifiers と同じ）。
  // はみ出していれば写真を小さくし、写真と絵を合わせた範囲を、枠の真ん中に置く。
  // 虫眼鏡の大きさは写真の大きさに合わせて変わるので、写真と一緒に同じ割合で小さくなる
  const base = { x: 0, y: 0, w: photoWidth, h: photoHeight };
  const bounds = magnifiersBounds(loaded, base);
  const fit = Math.min(1, INNER_WIDTH / bounds.w, card.frameHeight / bounds.h);
  const photoRect = {
    x: x + (INNER_WIDTH - bounds.w * fit) / 2 - bounds.x * fit,
    y: y + (card.frameHeight - bounds.h * fit) / 2 - bounds.y * fit,
    w: photoWidth * fit,
    h: photoHeight * fit,
  };
  ctx.drawImage(card.photo, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  drawLoadedMagnifiers(ctx, loaded, photoRect);
  ctx.restore();
  y += card.frameHeight + 10;

  // 撮った人
  drawAvatar(ctx, card.author, x, y, AUTHOR_AVATAR_SIZE);
  setFont(ctx, BODY_FONT_SIZE, 700);
  ctx.fillStyle = colors.ink;
  ctx.textBaseline = "middle";
  ctx.fillText(
    `${card.data.author.name}さんの写真`,
    x + AUTHOR_AVATAR_SIZE + 6,
    y + AUTHOR_AVATAR_SIZE / 2,
  );
  y += AUTHOR_AVATAR_SIZE + 8;

  // 本人のコメント
  const reasonBoxHeight = reasonHeight(card.reasonLines.length);
  ctx.beginPath();
  ctx.roundRect(x, y, INNER_WIDTH, reasonBoxHeight, INNER_RADIUS);
  ctx.fillStyle = colors.tealSoft;
  ctx.fill();
  setFont(ctx, 11, 700);
  ctx.fillStyle = colors.teal;
  drawLines(
    ctx,
    ["本人のコメント"],
    x + REASON_PADDING_X,
    y + REASON_PADDING_Y,
    REASON_LABEL_HEIGHT,
  );
  setFont(ctx, BODY_FONT_SIZE, 700);
  ctx.fillStyle = colors.ink;
  drawLines(
    ctx,
    card.reasonLines,
    x + REASON_PADDING_X,
    y + REASON_PADDING_Y + REASON_LABEL_HEIGHT,
    REASON_LINE_HEIGHT,
  );
  y += reasonBoxHeight + 8;

  // みんなのコメント
  if (card.comments.length === 0) {
    setFont(ctx, 12, 400);
    ctx.fillStyle = colors.muted;
    drawLines(
      ctx,
      ["コメントはありませんでした。"],
      x + REASON_PADDING_X,
      y,
      NO_COMMENTS_HEIGHT,
    );
    return;
  }
  for (const comment of card.comments) {
    const h = commentHeight(comment.lines.length);
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, INNER_WIDTH - 1, h - 1, INNER_RADIUS);
    ctx.fillStyle = colors.surface;
    ctx.fill();
    ctx.strokeStyle = colors.line;
    ctx.stroke();
    // 「！」が多いほど、オレンジを濃く重ねる。一番多いものは、枠をオレンジにする
    const tinted = comment.data.tint > 0;
    if (tinted) {
      ctx.save();
      ctx.globalAlpha = comment.data.tint;
      ctx.fillStyle = colors.accent;
      ctx.fill();
      if (comment.data.top) ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.accent;
      ctx.stroke();
      ctx.restore();
    }
    if (comment.data.exclamations !== null) {
      drawExclamations(
        ctx,
        comment.data.exclamations,
        x + INNER_WIDTH - COMMENT_PADDING,
        y + h / 2,
        colors,
      );
    }
    drawAvatar(
      ctx,
      comment.avatar,
      x + COMMENT_PADDING,
      y + COMMENT_PADDING,
      COMMENT_AVATAR_SIZE,
    );
    const textX = x + COMMENT_PADDING + COMMENT_AVATAR_SIZE + 8;
    const whoY = y + COMMENT_PADDING + COMMENT_WHO_HEIGHT / 2;
    setFont(ctx, 11, 700);
    // 灰や青緑の文字は、オレンジの上では読みにくいので黒にする（画面と同じ）
    ctx.fillStyle = tinted ? colors.ink : colors.muted;
    ctx.textBaseline = "middle";
    ctx.fillText(comment.data.name, textX, whoY);
    if (comment.data.point) {
      // 写真の一部分へのコメントのしるし（画面の .comment-pointed と同じ）
      const iconX = textX + ctx.measureText(comment.data.name).width + 6;
      const pointedColor = tinted ? colors.ink : colors.teal;
      drawSearchIcon(ctx, iconX, whoY - 5.5, 11, pointedColor);
      ctx.fillStyle = pointedColor;
      ctx.fillText("一部分", iconX + 13, whoY);
    }
    setFont(ctx, COMMENT_FONT_SIZE, 400);
    ctx.fillStyle = colors.ink;
    drawLines(
      ctx,
      comment.lines,
      textX,
      y + COMMENT_PADDING + COMMENT_WHO_HEIGHT,
      COMMENT_LINE_HEIGHT,
    );
    y += h + 6;
  }
}

/** 「！」のしるしと、その下の数を、right を右の端、middle を縦の真ん中にして描く（画面の .comment-exclamations と同じ） */
function drawExclamations(
  ctx: CanvasRenderingContext2D,
  count: number,
  right: number,
  middle: number,
  colors: Colors,
) {
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const centerX = right - EXCLAMATION_WIDTH / 2;
  const top =
    middle -
    (EXCLAMATION_MARK_SIZE + EXCLAMATION_GAP + EXCLAMATION_COUNT_SIZE) / 2;
  const markY = top + EXCLAMATION_MARK_SIZE / 2;
  ctx.beginPath();
  ctx.arc(centerX, markY, EXCLAMATION_MARK_SIZE / 2, 0, Math.PI * 2);
  ctx.fillStyle = colors.onAccent;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(centerX, markY, EXCLAMATION_MARK_SIZE / 2 - 1, 0, Math.PI * 2);
  ctx.fillStyle = count > 0 ? colors.accent : colors.disabled;
  ctx.fill();
  setFont(ctx, 12, 700);
  ctx.fillStyle = count > 0 ? colors.onAccent : colors.muted;
  ctx.fillText("！", centerX, markY);
  setFont(ctx, EXCLAMATION_COUNT_SIZE, 700);
  ctx.fillStyle = count > 0 ? colors.ink : colors.muted;
  ctx.fillText(
    String(count),
    centerX,
    top + EXCLAMATION_MARK_SIZE + EXCLAMATION_GAP + EXCLAMATION_COUNT_SIZE / 2,
  );
  ctx.restore();
}

// ---- 画像にする ----

/** 使う文字のフォントを読み込んでおく（読み込む前に描くと、ほかのフォントで描かれるため） */
async function loadFonts(photos: readonly CardPhoto[], prompt: string | null) {
  const text = [
    prompt ?? "",
    "本人のコメントはありませんでしたさんの写真一部分お題",
    ...photos.flatMap((p) => [
      p.author.name,
      p.reason,
      ...p.comments.flatMap((c) => [c.name, c.text]),
    ]),
  ].join("");
  await Promise.all(
    ([400, 700] as const).map((weight) =>
      document.fonts.load(`${weight} 14px ${FONT_FAMILY}`, text),
    ),
  );
}

/**
 * カードを並べた画像（JPEG）を作る。上にロゴとお題を置き、カードは columns 列に並べる。
 * 同じ行のカードは、高さをそろえる
 */
async function renderCards(
  photos: readonly CardPhoto[],
  prompt: string | null,
  columns: number,
): Promise<Blob> {
  await loadFonts(photos, prompt);
  const colors = readColors();
  const width =
    PAGE_PADDING * 2 + CARD_WIDTH * columns + CARD_GAP * (columns - 1);
  // 測るための canvas（大きさは、測ったあとで決める）
  const measure = createCanvas(1, 1).ctx;
  const [logo, ...cards] = await Promise.all([
    loadImage(logoUrl),
    ...photos.map((p) => prepareCard(measure, p, columns > 1)),
  ]);
  const logoWidth = (LOGO_HEIGHT * logo.naturalWidth) / logo.naturalHeight;
  setFont(measure, 13, 400);
  const promptLines = prompt
    ? wrapText(measure, `お題: ${prompt}`, width - PAGE_PADDING * 2)
    : [];
  const headerHeight =
    LOGO_HEIGHT +
    (promptLines.length > 0 ? 6 + promptLines.length * 13 * LINE_HEIGHT : 0);
  const rows: PreparedCard[][] = [];
  for (let i = 0; i < cards.length; i += columns) {
    rows.push(cards.slice(i, i + columns));
  }
  const rowHeights = rows.map((row) => Math.max(...row.map((c) => c.height)));
  const height =
    PAGE_PADDING * 2 +
    headerHeight +
    12 +
    rowHeights.reduce((sum, h) => sum + h, 0) +
    CARD_GAP * Math.max(0, rows.length - 1);

  const { canvas, ctx } = createCanvas(width * SCALE, height * SCALE);
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(logo, PAGE_PADDING, PAGE_PADDING, logoWidth, LOGO_HEIGHT);
  if (promptLines.length > 0) {
    setFont(ctx, 13, 400);
    ctx.fillStyle = colors.muted;
    drawLines(
      ctx,
      promptLines,
      PAGE_PADDING,
      PAGE_PADDING + LOGO_HEIGHT + 6,
      13 * LINE_HEIGHT,
    );
  }
  let top = PAGE_PADDING + headerHeight + 12;
  for (const [r, row] of rows.entries()) {
    const rowHeight = rowHeights[r] as number;
    for (const [c, card] of row.entries()) {
      await drawCard(
        ctx,
        card,
        colors,
        PAGE_PADDING + (CARD_WIDTH + CARD_GAP) * c,
        top,
        rowHeight,
      );
    }
    top += rowHeight + CARD_GAP;
  }
  return canvasToJpeg(canvas, CARD_QUALITY);
}

/** 写真 1 枚ぶんの視点カードの画像 */
export function renderCardImage(
  photo: CardPhoto,
  prompt: string | null,
): Promise<Blob> {
  return renderCards([photo], prompt, 1);
}

/** 全部の写真の視点カードを、横 2 列に並べた 1 枚の画像（写真が 1 枚なら 1 列） */
export function renderAllCardsImage(
  photos: readonly CardPhoto[],
  prompt: string | null,
): Promise<Blob> {
  return renderCards(photos, prompt, photos.length > 1 ? 2 : 1);
}

/**
 * 画像を端末に保存する（ブラウザのダウンロード）。
 * Discord のアクティビティの中では保存できないので、ボタンを出さない
 */
export function saveImage(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // すぐに捨てると保存が始まらないことがあるので、少し待ってから捨てる
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
