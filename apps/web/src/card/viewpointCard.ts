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
  type Rect,
} from "../photo/drawImage";
import { type CardSize, cardColumns, cardDateText } from "./cardLayout";

// 視点カード（結果画面で保存する画像と、Discord の DM・VC のチャットに送る画像）を描く。写真 1 枚ごとに、写真（虫眼鏡つき）・撮った人・本人のコメント・
// みんなのコメント（書いた人つき）を、結果画面のカードと同じ並びで 1 枚にする。
// 1 枚ぶんは、縦長・横長・正方形の決まった大きさでも作れる。全部まとめるときは、カードを並べた 1 枚の画像にする（cardLayout.ts）。
// 画像は端末の中で作る。サーバーに送るのは、Discord の DM・VC のチャットに送るときだけ（ルートの CLAUDE.md の「判断の基準」）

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
/** 写真と、その下の撮った人の間 */
const PHOTO_DETAIL_GAP = 10;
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
/** 写真を上、ほかを下に置く、決まった大きさの画像（縦長・正方形） */
type StackedPage = {
  /** 画像の大きさ（px） */
  width: number;
  height: number;
  /** 上と下に空けるところ（高さに対する割合） */
  top: number;
  bottom: number;
  /** 写真の枠を、最低でもこの高さにする（幅に対する割合） */
  photoMinRatio: number;
  /** みんなのコメントを何列に並べるか */
  commentColumns: number;
};
/** 縦長（9:16）。Instagram のストーリーでは、上に名前とアイコンが重なるので、上を広く空ける */
const PORTRAIT: StackedPage = {
  width: 1080,
  height: 1920,
  top: 0.1,
  bottom: 0.05,
  photoMinRatio: 0.5,
  commentColumns: 1,
};
/** 正方形。縦が短いので、コメントを 2 列にして、写真と字をなるべく大きくする */
const SQUARE: StackedPage = {
  width: 1080,
  height: 1080,
  top: 0.04,
  bottom: 0.04,
  photoMinRatio: 0.4,
  commentColumns: 2,
};
/** 横長（16:9）の画像の大きさ（px） */
const LANDSCAPE = { width: 1920, height: 1080 };
/** 横長の画像で、写真の枠の幅の上限と下限（カードの内側の幅に対する割合）と、写真と右の列の間 */
const LANDSCAPE_PHOTO_MAX = 0.58;
const LANDSCAPE_PHOTO_MIN = 0.3;
const LANDSCAPE_GAP = 16;
/** 横長の画像を描くときの、はじめの高さ（入りきらなければ、ここから広げる）と、広げる幅 */
const LANDSCAPE_MIN_HEIGHT = 450;
const FIT_STEP = 10;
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

/** 絵を読み込んだカード */
type LoadedCard = {
  data: CardPhoto;
  photo: HTMLImageElement;
  /** 写真の縦横比（幅 ÷ 高さ） */
  ratio: number;
  author: AvatarImage;
  /** コメントを書いた人のアバター。data.comments と同じ順 */
  commentAvatars: AvatarImage[];
};

/** カードの写真のほかのところ（撮った人・本人のコメント・みんなのコメント）を、幅に合わせて折り返したもの */
type Detail = {
  width: number;
  reasonLines: string[];
  /** みんなのコメント。1 行に並べるものごとに分け、高さは行の中でそろえる */
  commentRows: { height: number; comments: LaidOutComment[] }[];
  /** コメントのカード 1 つの幅 */
  commentWidth: number;
  height: number;
};

type LaidOutComment = {
  data: CardComment;
  avatar: AvatarImage;
  lines: string[];
};

/** コメントのカードどうしの間 */
const COMMENT_GAP = 6;

/** 本人のコメントの枠の中の余白と、見出し（「本人のコメント」）の行の高さ */
const REASON_PADDING_X = 12;
const REASON_PADDING_Y = 10;
const REASON_LABEL_HEIGHT = 11 * LINE_HEIGHT;
/** 本人のコメントと撮った人の文字の大きさ（画面のふつうの文字と同じ） */
const BODY_FONT_SIZE = 16;
const REASON_LINE_HEIGHT = BODY_FONT_SIZE * LINE_HEIGHT;
const COMMENT_LINE_HEIGHT = COMMENT_FONT_SIZE * LINE_HEIGHT;
const NO_COMMENTS_HEIGHT = 12 * LINE_HEIGHT;
const reasonHeight = (lines: number) =>
  REASON_PADDING_Y * 2 + REASON_LABEL_HEIGHT + lines * REASON_LINE_HEIGHT;

const commentHeight = (lines: number) =>
  COMMENT_PADDING * 2 +
  Math.max(
    COMMENT_AVATAR_SIZE,
    COMMENT_WHO_HEIGHT + lines * COMMENT_LINE_HEIGHT,
  );

async function loadCard(data: CardPhoto): Promise<LoadedCard> {
  const [photo, author, ...commentAvatars] = await Promise.all([
    loadImage(data.photoUrl),
    loadAvatar(data.author.avatar, data.author.avatarUrl),
    ...data.comments.map((c) => loadAvatar(c.avatar, c.avatarUrl)),
  ]);
  return {
    data,
    photo,
    ratio: photo.naturalWidth / photo.naturalHeight || 1,
    author,
    commentAvatars,
  };
}

/** 写真のほかのところを、width に収まるよう折り返し、高さを測る。コメントは columns 列に並べる */
function layoutDetail(
  ctx: CanvasRenderingContext2D,
  card: LoadedCard,
  width: number,
  columns = 1,
): Detail {
  setFont(ctx, BODY_FONT_SIZE, 700);
  const reasonLines = wrapText(
    ctx,
    card.data.reason,
    width - REASON_PADDING_X * 2,
  );
  setFont(ctx, COMMENT_FONT_SIZE, 400);
  // コメントの文を置ける幅（アバターの右）。右端に「！」の数を描くぶんは狭くする
  // 1 件だけのときは、列に分けずに幅いっぱいに置く
  const perRow = Math.max(1, Math.min(columns, card.data.comments.length));
  const commentWidth = (width - COMMENT_GAP * (perRow - 1)) / perRow;
  const textWidth =
    commentWidth - COMMENT_PADDING * 2 - COMMENT_AVATAR_SIZE - 8;
  const comments = card.data.comments.map((c, i) => ({
    data: c,
    avatar: card.commentAvatars[i] as AvatarImage,
    lines: wrapText(
      ctx,
      c.text,
      textWidth - (c.exclamations !== null ? EXCLAMATION_WIDTH + 8 : 0),
    ),
  }));
  const commentRows: Detail["commentRows"] = [];
  for (let i = 0; i < comments.length; i += perRow) {
    const row = comments.slice(i, i + perRow);
    commentRows.push({
      height: Math.max(...row.map((c) => commentHeight(c.lines.length))),
      comments: row,
    });
  }
  const commentsHeight =
    commentRows.length === 0
      ? NO_COMMENTS_HEIGHT
      : commentRows.reduce((sum, row) => sum + row.height, 0) +
        COMMENT_GAP * (commentRows.length - 1);
  return {
    width,
    reasonLines,
    commentRows,
    commentWidth,
    height:
      AUTHOR_AVATAR_SIZE +
      8 +
      reasonHeight(reasonLines.length) +
      8 +
      commentsHeight,
  };
}

/** カードの枠を描く */
function drawCardFrame(
  ctx: CanvasRenderingContext2D,
  colors: Colors,
  { x, y, w, h }: Rect,
) {
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, CARD_RADIUS);
  ctx.fillStyle = colors.surface;
  ctx.fill();
  ctx.strokeStyle = colors.line;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/**
 * 写真（切り取らず、枠の真ん中に置く）と虫眼鏡を、frame の枠の中に描く。
 * 写真からはみ出した虫眼鏡の絵まで、全部が枠に収まるようにする（画面の fitMagnifiers と同じ）
 */
async function drawPhoto(
  ctx: CanvasRenderingContext2D,
  card: LoadedCard,
  colors: Colors,
  frame: Rect,
) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(frame.x, frame.y, frame.w, frame.h, INNER_RADIUS);
  ctx.clip();
  ctx.fillStyle = colors.photoBg;
  ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
  const w = Math.min(frame.w, frame.h * card.ratio);
  const h = w / card.ratio;
  const marks: MagnifierMark[] = card.data.comments.flatMap((c) =>
    c.point && c.showMagnifier
      ? [{ point: c.point, avatar: c.avatar, avatarUrl: c.avatarUrl }]
      : [],
  );
  const loaded = await loadMagnifiers(marks);
  // はみ出していれば写真を小さくし、写真のまわりに余白を空けて、枠の真ん中に置く。
  // 余白は、絵がいちばん大きくはみ出した向きの幅に合わせて、上下左右とも同じにする（写真が片寄って見えないように）。
  // 虫眼鏡の大きさは写真の大きさに合わせて変わるので、写真と一緒に同じ割合で小さくなる
  const out = magnifiersBounds(loaded, { x: 0, y: 0, w, h });
  const margin = Math.max(
    0,
    -out.x,
    -out.y,
    out.x + out.w - w,
    out.y + out.h - h,
  );
  const bounds = {
    x: -margin,
    y: -margin,
    w: w + margin * 2,
    h: h + margin * 2,
  };
  const fit = Math.min(1, frame.w / bounds.w, frame.h / bounds.h);
  const photoRect = {
    x: frame.x + (frame.w - bounds.w * fit) / 2 - bounds.x * fit,
    y: frame.y + (frame.h - bounds.h * fit) / 2 - bounds.y * fit,
    w: w * fit,
    h: h * fit,
  };
  ctx.drawImage(card.photo, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  drawLoadedMagnifiers(ctx, loaded, photoRect);
  ctx.restore();
}

/** 写真のほかのところ（撮った人・本人のコメント・みんなのコメント）を、x・top を左上にして描く */
function drawDetail(
  ctx: CanvasRenderingContext2D,
  card: LoadedCard,
  detail: Detail,
  colors: Colors,
  x: number,
  top: number,
) {
  let y = top;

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
  const reasonBoxHeight = reasonHeight(detail.reasonLines.length);
  ctx.beginPath();
  ctx.roundRect(x, y, detail.width, reasonBoxHeight, INNER_RADIUS);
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
    detail.reasonLines,
    x + REASON_PADDING_X,
    y + REASON_PADDING_Y + REASON_LABEL_HEIGHT,
    REASON_LINE_HEIGHT,
  );
  y += reasonBoxHeight + 8;

  // みんなのコメント
  if (detail.commentRows.length === 0) {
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
  const w = detail.commentWidth;
  for (const row of detail.commentRows) {
    for (const [i, comment] of row.comments.entries()) {
      drawComment(ctx, comment, colors, {
        x: x + (w + COMMENT_GAP) * i,
        y,
        w,
        h: row.height,
      });
    }
    y += row.height + COMMENT_GAP;
  }
}

/** みんなのコメント 1 件のカードを描く */
function drawComment(
  ctx: CanvasRenderingContext2D,
  comment: LaidOutComment,
  colors: Colors,
  { x, y, w, h }: Rect,
) {
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, INNER_RADIUS);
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
      x + w - COMMENT_PADDING,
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
    "本人のコメントはありませんでしたさんの写真一部分お題: ·0123456789.",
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

/** 画像の上に置く、ロゴと、お題・日時の行 */
type Header = { logo: HTMLImageElement; lines: string[]; height: number };

/** お題と日時の文字の大きさ */
const CAPTION_FONT_SIZE = 13;
const CAPTION_LINE_HEIGHT = CAPTION_FONT_SIZE * LINE_HEIGHT;
/** 上のロゴ・お題・日時と、カードの間 */
const HEADER_GAP = 12;

/**
 * お題と日時を 1 行（「お題: ○○ · 2026.12.14 15:12」）にする。width に入りきらなければ、日時を次の行に分ける
 * （日時の途中で折り返さないように）。お題がなければ日時だけ
 */
function layoutHeader(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  prompt: string | null,
  date: Date,
  width: number,
): Header {
  setFont(ctx, CAPTION_FONT_SIZE, 400);
  const dateText = cardDateText(date);
  const oneLine = prompt ? `お題: ${prompt} · ${dateText}` : dateText;
  const lines =
    prompt && ctx.measureText(oneLine).width > width
      ? [...wrapText(ctx, `お題: ${prompt}`, width), dateText]
      : [oneLine];
  return {
    logo,
    lines,
    height: LOGO_HEIGHT + 6 + lines.length * CAPTION_LINE_HEIGHT,
  };
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  header: Header,
  colors: Colors,
  x: number,
  y: number,
) {
  const { logo } = header;
  const logoWidth = (LOGO_HEIGHT * logo.naturalWidth) / logo.naturalHeight;
  ctx.drawImage(logo, x, y, logoWidth, LOGO_HEIGHT);
  setFont(ctx, CAPTION_FONT_SIZE, 400);
  ctx.fillStyle = colors.muted;
  drawLines(ctx, header.lines, x, y + LOGO_HEIGHT + 6, CAPTION_LINE_HEIGHT);
}

/** 背景を塗った canvas を作る。width・height は描くときの大きさで、書き出すときに scale 倍する */
function createPage(
  width: number,
  height: number,
  scale: number,
  colors: Colors,
) {
  const page = createCanvas(width * scale, height * scale);
  page.ctx.scale(scale, scale);
  page.ctx.fillStyle = colors.bg;
  page.ctx.fillRect(0, 0, width, height);
  return page;
}

/**
 * カードを並べた画像（JPEG）を作る。上にロゴとお題・日時を置き、カードは columns 列に並べる。
 * 同じ行のカードは、高さをそろえる
 */
async function renderCards(
  photos: readonly CardPhoto[],
  prompt: string | null,
  date: Date,
  columns: number,
): Promise<Blob> {
  await loadFonts(photos, prompt);
  const colors = readColors();
  const width =
    PAGE_PADDING * 2 + CARD_WIDTH * columns + CARD_GAP * (columns - 1);
  // 測るための canvas（大きさは、測ったあとで決める）
  const measure = createCanvas(1, 1).ctx;
  const [logo, ...loaded] = await Promise.all([
    loadImage(logoUrl),
    ...photos.map(loadCard),
  ]);
  const header = layoutHeader(
    measure,
    logo,
    prompt,
    date,
    width - PAGE_PADDING * 2,
  );
  const cards = loaded.map((card) => {
    const detail = layoutDetail(measure, card, INNER_WIDTH);
    const frameHeight =
      columns > 1
        ? INNER_WIDTH * GRID_PHOTO_HEIGHT_RATIO
        : Math.min(
            INNER_WIDTH / card.ratio,
            INNER_WIDTH * PHOTO_MAX_HEIGHT_RATIO,
          );
    const height =
      CARD_PADDING * 2 + frameHeight + PHOTO_DETAIL_GAP + detail.height;
    return { card, detail, frameHeight, height };
  });
  const rows: (typeof cards)[] = [];
  for (let i = 0; i < cards.length; i += columns) {
    rows.push(cards.slice(i, i + columns));
  }
  const rowHeights = rows.map((row) => Math.max(...row.map((c) => c.height)));
  const height =
    PAGE_PADDING * 2 +
    header.height +
    HEADER_GAP +
    rowHeights.reduce((sum, h) => sum + h, 0) +
    CARD_GAP * Math.max(0, rows.length - 1);

  const { canvas, ctx } = createPage(width, height, SCALE, colors);
  drawHeader(ctx, header, colors, PAGE_PADDING, PAGE_PADDING);
  let top = PAGE_PADDING + header.height + HEADER_GAP;
  for (const [r, row] of rows.entries()) {
    const rowHeight = rowHeights[r] as number;
    for (const [c, { card, detail, frameHeight }] of row.entries()) {
      await drawStackedCard(ctx, card, detail, colors, {
        left: PAGE_PADDING + (CARD_WIDTH + CARD_GAP) * c,
        top,
        height: rowHeight,
        frameHeight,
      });
    }
    top += rowHeight + CARD_GAP;
  }
  return canvasToJpeg(canvas, CARD_QUALITY);
}

/** 写真を上、ほかを下に置いたカードを描く。height はカードの高さ（横に並べたとき、同じ行のカードの高さをそろえる） */
async function drawStackedCard(
  ctx: CanvasRenderingContext2D,
  card: LoadedCard,
  detail: Detail,
  colors: Colors,
  at: { left: number; top: number; height: number; frameHeight: number },
) {
  const w = detail.width;
  drawCardFrame(ctx, colors, {
    x: at.left,
    y: at.top,
    w: w + CARD_PADDING * 2,
    h: at.height,
  });
  const x = at.left + CARD_PADDING;
  const y = at.top + CARD_PADDING;
  await drawPhoto(ctx, card, colors, { x, y, w, h: at.frameHeight });
  drawDetail(
    ctx,
    card,
    detail,
    colors,
    x,
    y + at.frameHeight + PHOTO_DETAIL_GAP,
  );
}

/**
 * 縦長・正方形の画像。「自動」と同じく写真を上、ほかを下に置き、写真をなるべく大きくする。
 * コメントが多くて入りきらなければ、全体を小さく描く（描くときの幅を広げて、決まった大きさに縮める）
 */
async function renderStacked(
  photo: CardPhoto,
  prompt: string | null,
  date: Date,
  page: StackedPage,
): Promise<Blob> {
  await loadFonts([photo], prompt);
  const colors = readColors();
  const measure = createCanvas(1, 1).ctx;
  const [logo, card] = await Promise.all([loadImage(logoUrl), loadCard(photo)]);
  for (let width = CARD_WIDTH + PAGE_PADDING * 2; ; width += FIT_STEP) {
    const height = (width * page.height) / page.width;
    const innerWidth = width - (PAGE_PADDING + CARD_PADDING) * 2;
    const header = layoutHeader(
      measure,
      logo,
      prompt,
      date,
      width - PAGE_PADDING * 2,
    );
    const detail = layoutDetail(measure, card, innerWidth, page.commentColumns);
    // 写真のほかのものの高さと、写真に使える高さ
    const rest =
      header.height +
      HEADER_GAP +
      CARD_PADDING * 2 +
      PHOTO_DETAIL_GAP +
      detail.height;
    const area = height * (1 - page.top - page.bottom);
    const photoHeight = innerWidth / card.ratio;
    if (area - rest < Math.min(photoHeight, innerWidth * page.photoMinRatio)) {
      continue;
    }
    const frameHeight = Math.min(photoHeight, area - rest);
    const { canvas, ctx } = createPage(
      width,
      height,
      page.width / width,
      colors,
    );
    // 余った高さは上下に分ける
    const top = height * page.top + (area - rest - frameHeight) / 2;
    drawHeader(ctx, header, colors, PAGE_PADDING, top);
    await drawStackedCard(ctx, card, detail, colors, {
      left: PAGE_PADDING,
      top: top + header.height + HEADER_GAP,
      height: CARD_PADDING * 2 + frameHeight + PHOTO_DETAIL_GAP + detail.height,
      frameHeight,
    });
    return canvasToJpeg(canvas, CARD_QUALITY);
  }
}

/**
 * 横長（16:9）の画像。写真を左、撮った人・本人のコメント・みんなのコメントを右に置く。
 * コメントが多くて入りきらなければ、縦長と同じく全体を小さく描く
 */
async function renderLandscape(
  photo: CardPhoto,
  prompt: string | null,
  date: Date,
): Promise<Blob> {
  await loadFonts([photo], prompt);
  const colors = readColors();
  const measure = createCanvas(1, 1).ctx;
  const [logo, card] = await Promise.all([loadImage(logoUrl), loadCard(photo)]);
  for (let height = LANDSCAPE_MIN_HEIGHT; ; height += FIT_STEP) {
    const width = (height * LANDSCAPE.width) / LANDSCAPE.height;
    const contentWidth = width - PAGE_PADDING * 2;
    const innerWidth = contentWidth - CARD_PADDING * 2;
    const header = layoutHeader(measure, logo, prompt, date, contentWidth);
    // カードの内側に使える高さ
    const area =
      height - PAGE_PADDING * 2 - header.height - HEADER_GAP - CARD_PADDING * 2;
    const frameWidth = Math.min(
      Math.max(area * card.ratio, innerWidth * LANDSCAPE_PHOTO_MIN),
      innerWidth * LANDSCAPE_PHOTO_MAX,
    );
    const detail = layoutDetail(
      measure,
      card,
      innerWidth - frameWidth - LANDSCAPE_GAP,
    );
    if (detail.height > area) continue;
    // カードの高さは、写真と右の列の高いほうに合わせ、余った高さは上下に分ける
    const innerHeight = Math.max(
      Math.min(area, frameWidth / card.ratio),
      detail.height,
    );
    const { canvas, ctx } = createPage(
      width,
      height,
      LANDSCAPE.height / height,
      colors,
    );
    const top = PAGE_PADDING + (area - innerHeight) / 2;
    drawHeader(ctx, header, colors, PAGE_PADDING, top);
    const cardTop = top + header.height + HEADER_GAP;
    drawCardFrame(ctx, colors, {
      x: PAGE_PADDING,
      y: cardTop,
      w: contentWidth,
      h: innerHeight + CARD_PADDING * 2,
    });
    const x = PAGE_PADDING + CARD_PADDING;
    const y = cardTop + CARD_PADDING;
    await drawPhoto(ctx, card, colors, {
      x,
      y,
      w: frameWidth,
      h: innerHeight,
    });
    drawDetail(ctx, card, detail, colors, x + frameWidth + LANDSCAPE_GAP, y);
    return canvasToJpeg(canvas, CARD_QUALITY);
  }
}

/** 写真 1 枚ぶんの視点カードの画像 */
export function renderCardImage(
  photo: CardPhoto,
  prompt: string | null,
  date: Date,
  size: CardSize,
): Promise<Blob> {
  switch (size) {
    case "auto":
      return renderCards([photo], prompt, date, 1);
    case "portrait":
      return renderStacked(photo, prompt, date, PORTRAIT);
    case "square":
      return renderStacked(photo, prompt, date, SQUARE);
    case "landscape":
      return renderLandscape(photo, prompt, date);
  }
}

/** 全部の写真の視点カードを並べた 1 枚の画像（並べ方は cardColumns） */
export function renderAllCardsImage(
  photos: readonly CardPhoto[],
  prompt: string | null,
  date: Date,
): Promise<Blob> {
  return renderCards(photos, prompt, date, cardColumns(photos.length));
}

/**
 * 画像を端末に保存する（ブラウザのダウンロード）。
 * Discord のアクティビティの中では保存できないので、代わりに DM に送る（api.ts の sendCardToDm）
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
