import {
  COMMENT_MAX_LENGTH,
  DISCORD_BOT_PERMISSIONS,
  DISCORD_ROOM_CAPACITY,
  PLAYER_NAME_MAX_LENGTH,
  PlayerNameSchema,
  PROMPT_MAX_LENGTH,
  REASON_MAX_LENGTH,
} from "@repo/shared";
import { describe, expect, it } from "vitest";
import {
  authorizedUserOf,
  avatarUrlOf,
  botInGuildOf,
  botPermissionsOf,
  buildResultMessage,
  buildSummaryMessage,
  deniedBotPermissionsOf,
  discordConfig,
  dmRefusalOf,
  escapeMarkdown,
  playerNameOf,
} from "./discord";

const HASH = "0123456789abcdef0123456789abcdef";

describe("dmRefusalOf", () => {
  it("同じサーバーに Bot がいなければ noGuild", () => {
    expect(dmRefusalOf(50278, null)).toBe("noGuild");
    expect(dmRefusalOf(50007, false)).toBe("noGuild");
  });

  it("Bot がいるのに送れなければ、その人が DM を受け取らない", () => {
    expect(dmRefusalOf(50007, true)).toBe("refused");
    expect(dmRefusalOf(50007, null)).toBe("refused");
  });

  it("ほかの失敗は、権限のせいにしない", () => {
    expect(dmRefusalOf(null, false)).toBeNull();
    expect(dmRefusalOf(40003, true)).toBeNull();
  });
});

describe("discordConfig", () => {
  const full = {
    DISCORD_CLIENT_ID: "123",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_BOT_TOKEN: "bot",
  };

  it("3 つそろっていれば読む", () => {
    expect(discordConfig(full)).toEqual({
      clientId: "123",
      clientSecret: "secret",
      botToken: "bot",
    });
  });

  it("どれか 1 つでもない・空なら null", () => {
    expect(discordConfig({})).toBeNull();
    expect(discordConfig({ ...full, DISCORD_BOT_TOKEN: "" })).toBeNull();
    expect(discordConfig({ ...full, DISCORD_CLIENT_SECRET: 1 })).toBeNull();
  });
});

describe("authorizedUserOf", () => {
  const user = {
    id: "268473310986240001",
    username: "user_name",
    global_name: "表示名",
    avatar: HASH,
  };
  const authorization = {
    application: { id: "111", name: "ミカタ！" },
    scopes: ["identify", "guilds.members.read"],
    expires: "2026-12-21T00:00:00+00:00",
    user,
  };

  it("このアプリに出した認可なら、本人を返す", () => {
    expect(authorizedUserOf(authorization, "111")).toEqual(user);
  });

  it("ほかのアプリに出した認可なら、有効でも null（なりすましを防ぐ）", () => {
    expect(authorizedUserOf(authorization, "222")).toBeNull();
  });

  it("本人の情報がない（スコープ identify がない）・形が違うなら null", () => {
    const { user: _, ...withoutUser } = authorization;
    expect(authorizedUserOf(withoutUser, "111")).toBeNull();
    expect(authorizedUserOf({ user }, "111")).toBeNull();
    expect(authorizedUserOf(null, "111")).toBeNull();
  });
});

describe("playerNameOf", () => {
  const user = { username: "user_name", global_name: "表示名" };

  it("サーバーニックネーム → 表示名 → ユーザー名の順に使う", () => {
    expect(playerNameOf(user, { nick: "ニック" })).toBe("ニック");
    expect(playerNameOf(user, { nick: null })).toBe("表示名");
    expect(playerNameOf(user, null)).toBe("表示名");
    expect(playerNameOf({ ...user, global_name: null }, null)).toBe(
      "user_name",
    );
  });

  it("空白だけのニックネームは使わない", () => {
    expect(playerNameOf(user, { nick: "   " })).toBe("表示名");
  });

  it("見えない文字は除き、見える文字がない名前は使わない", () => {
    expect(playerNameOf(user, { nick: "\u202eニッ\u200bク" })).toBe("ニック");
    expect(playerNameOf(user, { nick: "\u3164\u200b" })).toBe("表示名");
    expect(playerNameOf({ username: "\u2800", global_name: null }, null)).toBe(
      "ゲスト",
    );
  });

  it("名前の上限までで切り、参加者の名前のスキーマに合う", () => {
    const name = playerNameOf(user, { nick: "あいうえおかきくけこさしすせそ" });
    expect(name).toBe("あいうえおかきくけこ");
    expect(PlayerNameSchema.safeParse(name).success).toBe(true);
  });

  it("絵文字を途中で切らない", () => {
    const name = playerNameOf(user, { nick: "あいうえおかきくけ😀😀" });
    expect(name).toBe("あいうえおかきくけ");
    expect(name.length).toBeLessThanOrEqual(PLAYER_NAME_MAX_LENGTH);
  });
});

describe("avatarUrlOf", () => {
  const user = { id: "111", avatar: HASH };

  it("サーバープロフィールのアイコンがあれば、それを使う", () => {
    expect(avatarUrlOf(user, { avatar: `a_${HASH}` }, "222")).toBe(
      `https://cdn.discordapp.com/guilds/222/users/111/avatars/a_${HASH}.png?size=64`,
    );
  });

  it("なければ Discord のアイコン、それもなければ null", () => {
    expect(avatarUrlOf(user, { avatar: null }, "222")).toBe(
      `https://cdn.discordapp.com/avatars/111/${HASH}.png?size=64`,
    );
    expect(avatarUrlOf({ id: "111", avatar: null }, null, null)).toBeNull();
  });

  it("ハッシュや ID の形が正しくなければ、URL に入れない", () => {
    expect(avatarUrlOf({ id: "111", avatar: "../x" }, null, null)).toBeNull();
    expect(avatarUrlOf({ id: "1/2", avatar: HASH }, null, null)).toBeNull();
    expect(avatarUrlOf(user, { avatar: HASH }, "../x")).toBe(
      `https://cdn.discordapp.com/avatars/111/${HASH}.png?size=64`,
    );
  });
});

describe("escapeMarkdown", () => {
  it("Discord の書式の記号の前に \\ を付ける", () => {
    expect(escapeMarkdown("**太字** _斜体_ `code` > 引用")).toBe(
      "\\*\\*太字\\*\\* \\_斜体\\_ \\`code\\` \\> 引用",
    );
  });

  it("ふつうの文はそのまま", () => {
    expect(escapeMarkdown("きれいな空！")).toBe("きれいな空！");
  });
});

describe("buildResultMessage", () => {
  const aoi = {
    author: { name: "あおい", avatarUrl: "https://cdn.discordapp.com/x.png" },
    reason: "空が*きれい*",
    comments: [
      { authorName: "はると", text: "雲の形", pointed: true },
      { authorName: "ゆい", text: "色がいい", pointed: false },
    ],
  };
  const haruto = {
    author: { name: "はると", avatarUrl: null },
    reason: "通学路",
    comments: [],
  };

  it("写真ごとに、写真・撮った人・本人のコメント・みんなのコメントを 1 つの Embed にし、1 つのメッセージにまとめる", () => {
    const { payload, filenames } = buildResultMessage(
      [aoi, haruto],
      "好きな場所",
    );
    expect(filenames).toEqual(["photo-1.jpg", "photo-2.jpg"]);
    expect(payload.attachments).toEqual([
      { id: 0, filename: "photo-1.jpg" },
      { id: 1, filename: "photo-2.jpg" },
    ]);
    expect(payload.embeds).toHaveLength(2);
    const [first, second] = payload.embeds;
    expect(first?.author).toEqual({
      name: "あおいさんの写真",
      icon_url: "https://cdn.discordapp.com/x.png",
    });
    expect(first?.image.url).toBe("attachment://photo-1.jpg");
    expect(first?.fields).toEqual([
      { name: "本人のコメント", value: "空が\\*きれい\\*" },
      { name: "はると（写真の一部分）", value: "雲の形" },
      { name: "ゆい", value: "色がいい" },
    ]);
    expect(first?.footer.text).toBe("ミカタ！ ・ お題: 好きな場所");
    expect(second?.image.url).toBe("attachment://photo-2.jpg");
  });

  it("コメントを書いた人の名前の書式も打ち消す（フィールドの名前には書式が効くため）", () => {
    const { payload } = buildResultMessage(
      [
        {
          ...haruto,
          comments: [
            { authorName: "**A**", text: "いい", pointed: true },
            { authorName: "_B_", text: "いい", pointed: false },
          ],
        },
      ],
      null,
    );
    expect(payload.embeds[0]?.fields.map((f) => f.name)).toEqual([
      "本人のコメント",
      "\\*\\*A\\*\\*（写真の一部分）",
      "\\_B\\_",
    ]);
  });

  it("誰にも通知しない", () => {
    expect(buildResultMessage([aoi], null).payload.allowed_mentions).toEqual({
      parse: [],
    });
  });

  it("コメントがなければ、なかったと書く。お題とアイコンがなければ出さない", () => {
    const [embed] = buildResultMessage([haruto], null).payload.embeds;
    expect(embed?.author).toEqual({ name: "はるとさんの写真" });
    expect(embed?.fields[1]).toEqual({
      name: "みんなのコメント",
      value: "コメントはありませんでした",
    });
    expect(embed?.footer.text).toBe("ミカタ！");
  });

  it("1 部屋の最大の人数ぶんでも、Discord の上限（Embed 10 個・文字 6000 字）に収まる", () => {
    const long = (n: number) => "@".repeat(n);
    const photo = {
      author: { name: long(PLAYER_NAME_MAX_LENGTH), avatarUrl: null },
      reason: long(REASON_MAX_LENGTH),
      comments: Array.from({ length: DISCORD_ROOM_CAPACITY - 1 }, () => ({
        authorName: long(PLAYER_NAME_MAX_LENGTH),
        text: long(COMMENT_MAX_LENGTH),
        pointed: true,
      })),
    };
    const { payload } = buildResultMessage(
      Array.from({ length: DISCORD_ROOM_CAPACITY }, () => photo),
      long(PROMPT_MAX_LENGTH),
    );
    expect(payload.embeds.length).toBeLessThanOrEqual(10);
    const chars = payload.embeds
      .flatMap((e) => [
        e.author.name,
        e.footer.text,
        ...e.fields.flatMap((f) => [f.name, f.value]),
      ])
      .join("").length;
    expect(chars).toBeLessThanOrEqual(6000);
  });
});

describe("buildSummaryMessage", () => {
  it("まとめ画像だけを添付し、通知を出さない", () => {
    const { payload, filename } = buildSummaryMessage();
    expect(payload.embeds).toEqual([]);
    expect(payload.attachments).toEqual([{ id: 0, filename }]);
    expect(payload.allowed_mentions).toEqual({ parse: [] });
    // SUPPRESS_NOTIFICATIONS
    expect(payload.flags).toBe(4096);
  });
});

describe("botInGuildOf", () => {
  it.each([200, 204])("%s: 入っている", (status) => {
    expect(botInGuildOf(status)).toBe(true);
  });

  it.each([403, 404])("%s: 入っていない", (status) => {
    expect(botInGuildOf(status)).toBe(false);
  });

  it.each([401, 429, 500, 502])("%s: 分からない", (status) => {
    expect(botInGuildOf(status)).toBeNull();
  });
});

describe("botPermissionsOf", () => {
  const all = {
    viewChannel: true,
    connect: true,
    sendMessages: true,
    embedLinks: true,
    attachFiles: true,
  };

  it("求めている権限がそろっていれば、全部 true", () => {
    const permissions = String(DISCORD_BOT_PERMISSIONS);
    expect(botPermissionsOf({ permissions })).toEqual(all);
  });

  it("ない権限だけ false（ほかの権限のビットは関係しない）", () => {
    const without = (bit: number) => ({
      permissions: String(
        (2n ** 50n + BigInt(DISCORD_BOT_PERMISSIONS)) ^ BigInt(bit),
      ),
    });
    expect(botPermissionsOf(without(1 << 11))).toEqual({
      ...all,
      sendMessages: false,
    });
    expect(botPermissionsOf(without(1 << 14))).toEqual({
      ...all,
      embedLinks: false,
    });
    expect(botPermissionsOf(without(1 << 15))).toEqual({
      ...all,
      attachFiles: false,
    });
  });

  it("管理者は、全部持っている", () => {
    expect(botPermissionsOf({ permissions: "8" })).toEqual(all);
  });

  it("読めない答えは null", () => {
    expect(botPermissionsOf(null)).toBeNull();
    expect(botPermissionsOf({ permissions: "abc" })).toBeNull();
  });
});

describe("deniedBotPermissionsOf", () => {
  const unknown = { sendMessages: null, embedLinks: null, attachFiles: null };

  it("チャンネルも読めなければ、チャンネルが見えない", () => {
    expect(deniedBotPermissionsOf(403)).toEqual({
      viewChannel: false,
      connect: null,
      ...unknown,
    });
  });

  it("チャンネルは読めれば、接続がない", () => {
    expect(deniedBotPermissionsOf(200)).toEqual({
      viewChannel: true,
      connect: false,
      ...unknown,
    });
  });

  it.each([404, 429, 500])("%s: 分からない", (status) => {
    expect(deniedBotPermissionsOf(status)).toBeNull();
  });
});
