import { describe, expect, it } from "vitest";
import {
  AnyRoomIdSchema,
  acceptReaction,
  acceptWithin,
  ClientMessageSchema,
  COMMENT_MAX_LENGTH,
  CommentTextSchema,
  CustomPromptSchema,
  cleanLine,
  cleanText,
  DEFAULT_MAGNIFIER_SIZE,
  DEFAULT_PROMPT_STYLE,
  DISCORD_BOT_PERMISSIONS,
  DiscordJoinRequestSchema,
  DiscordRoomIdSchema,
  discordBotInstallUrl,
  hasEnoughPlayers,
  MIN_PLAYERS,
  MODE_PROMPTS,
  ModeSchema,
  PHASE_INTRO_MS,
  PLAYER_NAME_MAX_LENGTH,
  PlayerNameSchema,
  PROMPT_INTRO_MS,
  PROMPT_MAX_LENGTH,
  postsToDiscordChannel,
  REACTION_LIMIT_PER_SECOND,
  REASON_MAX_LENGTH,
  ReasonTextSchema,
  ROOM_CAPACITY,
  RoomIdSchema,
  showsPromptIntro,
} from "./index";

describe("RoomIdSchema", () => {
  it.each(["100000", "482915", "999999"])("%s を受け付ける", (id) => {
    expect(RoomIdSchema.safeParse(id).success).toBe(true);
  });

  it.each([
    ["先頭が 0", "012345"],
    ["5 桁", "12345"],
    ["7 桁", "1234567"],
    ["数字以外を含む", "12a456"],
    ["全角数字", "１２３４５６"],
    ["空", ""],
  ])("%s（%s）は受け付けない", (_, id) => {
    expect(RoomIdSchema.safeParse(id).success).toBe(false);
  });
});

describe("DiscordRoomIdSchema", () => {
  const id = `d${"0123456789abcdef".repeat(2)}`;

  it("d と 32 桁の 16 進数を受け付ける", () => {
    expect(DiscordRoomIdSchema.safeParse(id).success).toBe(true);
  });

  it.each([
    ["6 桁の数字", "482915"],
    ["d がない", id.slice(1)],
    ["31 桁", id.slice(0, -1)],
    ["大文字", id.toUpperCase()],
    ["16 進数でない文字", `d${"g".repeat(32)}`],
  ])("%s は受け付けない", (_, value) => {
    expect(DiscordRoomIdSchema.safeParse(value).success).toBe(false);
  });

  it("AnyRoomIdSchema は、6 桁のルーム ID と Discord の部屋の ID のどちらも受け付ける", () => {
    expect(AnyRoomIdSchema.safeParse("482915").success).toBe(true);
    expect(AnyRoomIdSchema.safeParse(id).success).toBe(true);
    expect(AnyRoomIdSchema.safeParse("012345").success).toBe(false);
  });
});

describe("DiscordJoinRequestSchema", () => {
  const accepts = (instanceId: string) =>
    DiscordJoinRequestSchema.safeParse({ instanceId }).success;

  it("Discord のインスタンスの ID を受け付ける", () => {
    expect(
      accepts("i-1276580072400224306-gc-912952092627435520-912954213460484116"),
    ).toBe(true);
    expect(accepts("i-1276580072400224306-pc-912954213460484116")).toBe(true);
  });

  it.each([
    ["空", ""],
    ["1 つ上を指すもの", ".."],
    ["いまの場所を指すもの", "."],
    ["/ を含むもの", "i-1/../../../users/@me"],
    ["% を含むもの", "i-1%2f..%2f"],
    ["改行で終わるもの", "i-1\n"],
    ["長すぎるもの", "1".repeat(257)],
  ])("%s は受け付けない（Discord の API の URL に入れるため）", (_, id) => {
    expect(accepts(id)).toBe(false);
  });
});

describe("cleanText", () => {
  it.each([
    ["制御文字", "あ\u0000い\u0007う\u007f\u0085", "あいう"],
    ["文字の向きを変える文字", "\u202eabc\u202c\u2066d\u2069\u200f", "abcd"],
    ["幅のない文字", "は\u200bる\u200cと\u2060\ufeff", "はると"],
    ["空白に見えるハングルの文字と点字", "は\u3164る\uffa0と\u2800", "はると"],
    ["行と段落の区切り", "あ\u2028い\u2029う", "あいう"],
    ["復帰（改行の前のもの）", "あ\r\nい", "あ\nい"],
  ])("%s を除く", (_, text, expected) => {
    expect(cleanText(text)).toBe(expected);
  });

  it.each([
    ["つなげた絵文字", "👨\u200d👩\u200d👧"],
    ["絵文字の形を選ぶ文字", "❤\ufe0f"],
    ["漢字の形を選ぶ文字", "辻\u{e0100}"],
    ["旗の絵文字", "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}"],
    ["改行", "1 行目\n2 行目"],
    ["全角の空白", "山田　花子"],
  ])("%s は残す", (_, text) => {
    expect(cleanText(text)).toBe(text);
  });

  it("タブは空白にする", () => {
    expect(cleanText("あ\tい")).toBe("あ い");
  });

  it("見える文字が 1 つもなければ空にする", () => {
    expect(cleanText("\u200b\u200b")).toBe("");
    expect(cleanText("\u200d\ufe0f")).toBe("");
    expect(cleanText(" 　\n")).toBe("");
  });
});

describe("cleanLine", () => {
  it("改行を空白にして、1 行にする", () => {
    expect(cleanLine("あ\n\nい\r\nう")).toBe("あ い う");
  });
});

// 名前・コメント・撮った理由は、どれも「前後の空白を除いて 1 文字以上、上限まで」の同じ形
describe.each([
  ["PlayerNameSchema", PlayerNameSchema, PLAYER_NAME_MAX_LENGTH],
  ["CommentTextSchema", CommentTextSchema, COMMENT_MAX_LENGTH],
  ["ReasonTextSchema", ReasonTextSchema, REASON_MAX_LENGTH],
] as const)("%s", (_, schema, max) => {
  it("上限ちょうどの長さを受け付ける", () => {
    expect(schema.safeParse("あ".repeat(max)).success).toBe(true);
  });

  it("上限を 1 文字でも超えたら受け付けない", () => {
    expect(schema.safeParse("あ".repeat(max + 1)).success).toBe(false);
  });

  it("空と、空白だけは受け付けない", () => {
    expect(schema.safeParse("").success).toBe(false);
    expect(schema.safeParse("   ").success).toBe(false);
    expect(schema.safeParse("　").success).toBe(false);
  });

  it("前後の空白を除いた値を返す", () => {
    expect(schema.parse("  こんにちは  ")).toBe("こんにちは");
  });

  it("前後の空白は長さに数えない", () => {
    expect(schema.safeParse(` ${"あ".repeat(max)} `).success).toBe(true);
  });

  it("見えない文字は除き、それだけなら受け付けない", () => {
    expect(schema.parse("\u202eはる\u200bと")).toBe("はると");
    expect(schema.safeParse("\u200b\u3164").success).toBe(false);
    expect(schema.safeParse("\u200d").success).toBe(false);
  });
});

describe("改行の扱い", () => {
  it("名前とお題は 1 行にし、コメントと撮った理由は改行を残す", () => {
    expect(PlayerNameSchema.parse("あ\nい")).toBe("あ い");
    expect(CustomPromptSchema.parse("あ\nい")).toBe("あ い");
    expect(CommentTextSchema.parse("あ\nい")).toBe("あ\nい");
    expect(ReasonTextSchema.parse("あ\nい")).toBe("あ\nい");
  });
});

// 画面の入力欄は 30 文字を超えても打てて、送るボタンを止めているだけなので、
// 30 文字の上限を最終的に守らせるのは、サーバーがこのスキーマでメッセージを確かめること（#38）
describe("ClientMessageSchema", () => {
  it.each([
    [
      "写真全体へのコメント",
      { type: "comment", postId: "post-1", text: "いい写真", point: null },
    ],
    [
      "写真の一部分へのコメント",
      {
        type: "comment",
        postId: "post-1",
        text: "ここが好き",
        point: { x: 0, y: 1, size: "large" },
      },
    ],
    ["撮った理由", { type: "post", reason: "夕焼けがきれいだった" }],
    ["モード", { type: "setMode", mode: "icebreak" }],
    ["お題の出し方", { type: "setPromptStyle", style: "host" }],
    ["ホストが書いたお題", { type: "setCustomPrompt", text: "駅前の不便" }],
    ["書きかけで空のお題", { type: "setCustomPrompt", text: "" }],
    [
      "30 文字のお題",
      { type: "setCustomPrompt", text: "あ".repeat(PROMPT_MAX_LENGTH) },
    ],
    ["ホストの次へ", { type: "advance", step: 3 }],
    ["準備OK", { type: "ready", step: 3 }],
    ["準備OKの取り消し", { type: "unready", step: 3 }],
    ["リアクション", { type: "reaction", kind: "sparkle" }],
    ["ルームに戻る", { type: "returnToLobby" }],
    ["もう一度", { type: "playAgain" }],
    ["VC のチャットに送る", { type: "setChannelPost", enabled: false }],
    ["Bot の確かめ直し", { type: "checkDiscordBot" }],
  ])("%s を受け付ける", (_, message) => {
    expect(ClientMessageSchema.safeParse(message).success).toBe(true);
  });

  it("hello の端末の情報は、なくても、形が正しくなくても、つなげるようにする", () => {
    const hello = { type: "hello", token: "0".repeat(64) };
    expect(ClientMessageSchema.parse(hello)).toEqual(hello);
    expect(
      ClientMessageSchema.parse({ ...hello, device: { os: "知らない OS" } }),
    ).toEqual({ ...hello, device: undefined });
  });

  it.each([
    [
      "31 文字のコメント",
      {
        type: "comment",
        postId: "post-1",
        text: "あ".repeat(COMMENT_MAX_LENGTH + 1),
        point: null,
      },
    ],
    [
      "空のコメント",
      { type: "comment", postId: "post-1", text: "  ", point: null },
    ],
    [
      "写真の外に置いた虫眼鏡",
      {
        type: "comment",
        postId: "post-1",
        text: "ここ",
        point: { x: 1.2, y: 0.5, size: "medium" },
      },
    ],
    [
      "ない虫眼鏡の大きさ",
      {
        type: "comment",
        postId: "post-1",
        text: "ここ",
        point: { x: 0.5, y: 0.5, size: "huge" },
      },
    ],
    [
      "31 文字の撮った理由",
      { type: "post", reason: "あ".repeat(REASON_MAX_LENGTH + 1) },
    ],
    ["空の撮った理由", { type: "post", reason: "" }],
    ["ないモード", { type: "setMode", mode: "hard" }],
    ["ないお題の出し方", { type: "setPromptStyle", style: "vote" }],
    [
      "31 文字のお題",
      { type: "setCustomPrompt", text: "あ".repeat(PROMPT_MAX_LENGTH + 1) },
    ],
    ["負の step", { type: "advance", step: -1 }],
    ["step のない取り消し", { type: "unready" }],
    ["ないリアクション", { type: "reaction", kind: "fire" }],
    ["送るかが真偽値でない", { type: "setChannelPost", enabled: "on" }],
    ["ない種類のメッセージ", { type: "cheat" }],
  ])("%s は受け付けない", (_, message) => {
    expect(ClientMessageSchema.safeParse(message).success).toBe(false);
  });

  it("キックは、再参加を許可しないかを指定しなければ、許可する", () => {
    expect(ClientMessageSchema.parse({ type: "kick", playerId: "p2" })).toEqual(
      { type: "kick", playerId: "p2", ban: false },
    );
  });

  // 大きさを選べるようにする前の画面（開いたままのタブ）から届いても、コメントできるようにする
  it("虫眼鏡の大きさがなければ、中にする", () => {
    const parsed = ClientMessageSchema.parse({
      type: "comment",
      postId: "post-1",
      text: "ここ",
      point: { x: 0.5, y: 0.5 },
    });
    expect(parsed.type === "comment" && parsed.point?.size).toBe(
      DEFAULT_MAGNIFIER_SIZE,
    );
  });
});

describe("お題", () => {
  it("前後の空白を除き、除いたあとの長さで 30 文字までにする", () => {
    const text = ` ${"あ".repeat(PROMPT_MAX_LENGTH)} `;
    const result = ClientMessageSchema.parse({ type: "setCustomPrompt", text });
    expect(result).toEqual({
      type: "setCustomPrompt",
      text: "あ".repeat(PROMPT_MAX_LENGTH),
    });
  });

  it("「もう一度」を受け付ける", () => {
    expect(ClientMessageSchema.parse({ type: "playAgain" })).toEqual({
      type: "playAgain",
    });
  });

  it("モードごとのはじめの出し方は、カジュアル＝なし、アイスブレイク＝ランダム、アイデアハック＝ホストが決める", () => {
    expect(DEFAULT_PROMPT_STYLE).toEqual({
      casual: "none",
      icebreak: "random",
      ideahack: "host",
    });
  });

  it.each(ModeSchema.options)(
    "%s のお題の候補は、空でなく 30 文字まで",
    (mode) => {
      const prompts = MODE_PROMPTS[mode];
      expect(prompts.length).toBeGreaterThan(0);
      for (const prompt of prompts) {
        expect(CustomPromptSchema.parse(prompt)).toBe(prompt);
      }
    },
  );
});

describe("お題の演出", () => {
  it("「はじめる」では、お題なしでもいつも出す", () => {
    expect(showsPromptIntro("lobby", null, "好きな場所")).toBe(true);
    expect(showsPromptIntro("lobby", null, null)).toBe(true);
  });

  it("「もう一度」では、お題が変わったときだけ出す", () => {
    expect(showsPromptIntro("result", "好きな場所", "最近のお気に入り")).toBe(
      true,
    );
    expect(showsPromptIntro("result", "好きな場所", "好きな場所")).toBe(false);
    expect(showsPromptIntro("result", null, null)).toBe(false);
  });

  it("全体の時間は、各段階の合計", () => {
    expect(PROMPT_INTRO_MS).toBe(5200);
  });
});

const NOW = 1_000_000;

describe("acceptWithin", () => {
  it("決めた時間のあいだに、上限の回数まで受け付ける", () => {
    expect(acceptWithin([], NOW, 2, 60_000)).toEqual([NOW]);
    expect(acceptWithin([NOW - 1], NOW, 2, 60_000)).toEqual([NOW - 1, NOW]);
    expect(acceptWithin([NOW - 2, NOW - 1], NOW, 2, 60_000)).toBe(null);
  });

  it("時間がたった分は数えない", () => {
    expect(acceptWithin([NOW - 60_000, NOW - 1], NOW, 2, 60_000)).toEqual([
      NOW - 1,
      NOW,
    ]);
  });
});

describe("acceptReaction", () => {
  it("1 秒に上限の数までは受け付け、超えた分は null", () => {
    let history: number[] = [];
    for (let i = 0; i < REACTION_LIMIT_PER_SECOND; i++) {
      const next = acceptReaction(history, NOW + i);
      expect(next).not.toBe(null);
      history = next ?? [];
    }
    expect(acceptReaction(history, NOW + 999)).toBe(null);
  });

  it("1 秒たったら、また受け付ける", () => {
    const history = Array.from(
      { length: REACTION_LIMIT_PER_SECOND },
      (_, i) => NOW + i,
    );
    // いちばん古い NOW から 1 秒たつと、1 つ空く
    expect(acceptReaction(history, NOW + 1000)).toHaveLength(
      REACTION_LIMIT_PER_SECOND,
    );
  });

  it("古い時刻は履歴から捨てる", () => {
    expect(acceptReaction([NOW - 5000, NOW - 2000], NOW)).toEqual([NOW]);
  });
});

describe("discordBotInstallUrl", () => {
  it("いまのサーバーに、決めた権限で Bot を追加する URL を作る", () => {
    expect(discordBotInstallUrl("111", "222")).toBe(
      "https://discord.com/oauth2/authorize?client_id=111" +
        `&permissions=${DISCORD_BOT_PERMISSIONS}&integration_type=0` +
        "&scope=bot%20applications.commands&guild_id=222&disable_guild_select=true",
    );
  });

  it("権限は、チャンネルを見る・メッセージを送信・埋め込みリンク・ファイルを添付", () => {
    expect(DISCORD_BOT_PERMISSIONS).toBe(1024 + 2048 + 16384 + 32768);
  });
});

describe("postsToDiscordChannel", () => {
  const permissions = {
    viewChannel: true,
    connect: true,
    sendMessages: true,
    embedLinks: true,
    attachFiles: true,
  };
  const discord = {
    canPost: true,
    postToChannel: true,
    botInGuild: true,
    botPermissions: permissions,
  };

  it("オンで、Bot がいて、権限がそろっていれば送る", () => {
    expect(postsToDiscordChannel(discord)).toBe(true);
  });

  it("確かめられていないだけなら送る", () => {
    expect(
      postsToDiscordChannel({
        ...discord,
        botInGuild: null,
        botPermissions: null,
      }),
    ).toBe(true);
  });

  it("送れないと分かっているか、オフなら送らない", () => {
    for (const change of [
      { canPost: false },
      { postToChannel: false },
      { botInGuild: false },
      { botPermissions: { ...permissions, attachFiles: false } },
    ]) {
      expect(postsToDiscordChannel({ ...discord, ...change })).toBe(false);
    }
  });
});

describe("hasEnoughPlayers", () => {
  it("2 人から始められる", () => {
    expect(hasEnoughPlayers(0)).toBe(false);
    expect(hasEnoughPlayers(1)).toBe(false);
    expect(hasEnoughPlayers(MIN_PLAYERS)).toBe(true);
    expect(hasEnoughPlayers(ROOM_CAPACITY)).toBe(true);
  });
});

describe("PHASE_INTRO_TIMELINE", () => {
  it("コメント・共有に進んだときの演出は、全体で 3 秒", () => {
    expect(PHASE_INTRO_MS).toBe(3000);
  });
});
