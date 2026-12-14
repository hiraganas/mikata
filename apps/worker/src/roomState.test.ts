import { type Phase, RoomStateSchema } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { canExclaim, type RoomData, roomStateFor } from "./roomState";

// 3 人の部屋。それぞれが写真を 1 枚ずつ投稿し、ほかの人の写真にコメントしている。
// 撮った理由とコメントの本文は、ほかのどの文字列とも重ならないようにし、JSON に入っていないかを文字列で確かめる
const base: RoomData = {
  roomId: "482915",
  phase: "lobby",
  mode: "casual",
  promptStyle: "host",
  customPrompt: "お題-ホストが書いた",
  // lobby では prompt は使わない（始めたときに決める）。lobby で送らないことを確かめるため、入れておく
  prompt: "お題-決まった",
  players: [
    {
      id: "p1",
      token: "secret-token-1",
      name: "あおい",
      isHost: true,
      avatar: 0,
      avatarUrl: null,
    },
    {
      id: "p2",
      token: "secret-token-2",
      name: "はると",
      isHost: false,
      avatar: 1,
      avatarUrl: null,
    },
    {
      id: "p3",
      token: "secret-token-3",
      name: "ゆい",
      isHost: false,
      avatar: 2,
      avatarUrl: null,
    },
  ],
  leftPlayers: [],
  watchers: [
    {
      id: "w1",
      name: "観戦-そら",
      avatarUrl: "https://cdn.discordapp.com/avatars/1/a.webp",
      waiting: true,
    },
    { id: "w2", name: "観戦-りく", avatarUrl: null, waiting: false },
  ],
  connectedIds: new Set(["p1", "p3"]),
  step: 0,
  deadline: null,
  // 見せる順（サーバーがばらばらにした順）
  posts: [
    { id: "post-b", authorId: "p2", reason: "理由-はると" },
    { id: "post-c", authorId: "p3", reason: "理由-ゆい" },
    { id: "post-a", authorId: "p1", reason: "理由-あおい" },
  ],
  comments: [
    {
      id: "c1",
      postId: "post-b",
      authorId: "p1",
      text: "コメント-あおい→はると",
      point: { x: 0.25, y: 0.75, size: "large" },
      exclaimedBy: [],
    },
    {
      id: "c2",
      postId: "post-b",
      authorId: "p3",
      text: "コメント-ゆい→はると",
      point: null,
      exclaimedBy: [],
    },
    {
      id: "c3",
      postId: "post-c",
      authorId: "p1",
      text: "コメント-あおい→ゆい",
      point: null,
      exclaimedBy: [],
    },
    {
      id: "c4",
      postId: "post-a",
      authorId: "p2",
      text: "コメント-はると→あおい",
      point: null,
      exclaimedBy: [],
    },
  ],
  postingEditingIds: new Set(),
  commentingDoneIds: new Set(["p1"]),
  commentingPhotos: new Map([["p2", "post-a"]]),
  readyIds: new Set(),
  awaitingNextGame: false,
  discord: null,
  reveal: null,
};

const reasons = base.posts.map((p) => ({ owner: p.authorId, text: p.reason }));
const comments = base.comments.map((c) => ({
  owner: c.authorId,
  text: c.text,
}));

const stateFor = (viewer: string, patch: Partial<RoomData>) =>
  roomStateFor(viewer, { ...base, ...patch });
const jsonFor = (viewer: string, patch: Partial<RoomData>) =>
  JSON.stringify(stateFor(viewer, patch));

const viewers = ["p1", "p2", "p3"];
const PHASES: Phase[] = ["lobby", "posting", "commenting", "reveal", "result"];

describe("roomStateFor: どのフェーズでも", () => {
  it.each(PHASES)("%s: トークンを誰にも送らない", (phase) => {
    for (const viewer of viewers) {
      const json = jsonFor(viewer, {
        phase,
        reveal:
          phase === "reveal"
            ? {
                photoIndex: 0,
                openedComments: 0,
                reasonRevealed: false,
                awaitingReady: false,
              }
            : null,
      });
      expect(json).not.toContain("secret-token");
      expect(json).not.toContain("token");
    }
  });

  it.each(PHASES)("%s: サーバーが送るメッセージのスキーマに合う", (phase) => {
    const state = stateFor("p1", {
      phase,
      reveal:
        phase === "reveal"
          ? {
              photoIndex: 1,
              openedComments: 1,
              reasonRevealed: false,
              awaitingReady: false,
            }
          : null,
    });
    expect(RoomStateSchema.safeParse(state).success).toBe(true);
  });

  it("参加者を参加した順のまま、名前・ホストか・アバター・つながっているかを付けて返す", () => {
    expect(stateFor("p2", { phase: "posting" }).players).toMatchObject([
      {
        id: "p1",
        name: "あおい",
        isHost: true,
        avatar: 0,
        avatarUrl: null,
        connected: true,
      },
      {
        id: "p2",
        name: "はると",
        isHost: false,
        avatar: 1,
        avatarUrl: null,
        connected: false,
      },
      {
        id: "p3",
        name: "ゆい",
        isHost: false,
        avatar: 2,
        avatarUrl: null,
        connected: true,
      },
    ]);
  });

  it("待機とふりかえりでは、接続が切れている人も「切断中」にしない", () => {
    const connected = (phase: Phase) =>
      stateFor("p1", { phase }).players.map((p) => p.connected);
    expect(connected("lobby")).toEqual([true, true, true]);
    expect(connected("result")).toEqual([true, true, true]);
    expect(connected("posting")).toEqual([true, false, true]);
    expect(connected("commenting")).toEqual([true, false, true]);
  });
});

describe("roomStateFor: お題", () => {
  it("lobby では、ホストが書いたお題をホストにだけ送る", () => {
    expect(stateFor("p1", {}).customPrompt).toBe("お題-ホストが書いた");
    for (const viewer of ["p2", "p3"]) {
      const json = jsonFor(viewer, {});
      expect(json).not.toContain("お題-ホストが書いた");
      expect(stateFor(viewer, {}).customPrompt).toBeNull();
    }
  });

  it("お題の出し方は全員に送る", () => {
    for (const viewer of viewers) {
      expect(stateFor(viewer, {}).promptStyle).toBe("host");
    }
  });

  it("lobby では、決まったお題を送らない", () => {
    for (const viewer of viewers) {
      expect(stateFor(viewer, {}).prompt).toBeNull();
    }
  });

  it.each(["posting", "commenting", "reveal", "result"] as const)(
    "%s では、全員に同じお題を送り、ホストが書きかけたお題は送らない",
    (phase) => {
      for (const viewer of viewers) {
        const state = stateFor(viewer, {
          phase,
          reveal:
            phase === "reveal"
              ? {
                  photoIndex: 0,
                  openedComments: 0,
                  reasonRevealed: false,
                  awaitingReady: false,
                }
              : null,
        });
        expect(state.prompt).toBe("お題-決まった");
        expect(state.customPrompt).toBeNull();
      }
    },
  );
});

describe.each(["lobby", "posting", "commenting"] as const)(
  "roomStateFor: %s（reveal の前）",
  (phase) => {
    it("撮った理由は、投稿した本人にだけ送る", () => {
      for (const viewer of viewers) {
        const json = jsonFor(viewer, { phase });
        for (const reason of reasons) {
          if (reason.owner === viewer) continue;
          expect(json).not.toContain(reason.text);
        }
      }
    });

    it("コメントは、書いた本人以外には送らない", () => {
      for (const viewer of viewers) {
        const json = jsonFor(viewer, { phase });
        for (const comment of comments) {
          if (comment.owner === viewer) continue;
          expect(json).not.toContain(comment.text);
        }
      }
    });

    it("写真の投稿者を、本人以外には送らない", () => {
      for (const viewer of viewers) {
        for (const photo of stateFor(viewer, { phase }).photos) {
          expect([null, viewer]).toContain(photo.authorId);
        }
      }
    });

    it("自分の投稿は、myPost で本人に送る", () => {
      expect(stateFor("p3", { phase }).myPost).toEqual({
        id: "post-c",
        reason: "理由-ゆい",
      });
    });
  },
);

describe("roomStateFor: posting", () => {
  it("ほかの人の写真は送らない", () => {
    expect(stateFor("p1", { phase: "posting" }).photos).toEqual([]);
  });

  it("投稿し終えた人を done にする", () => {
    const state = stateFor("p1", {
      phase: "posting",
      posts: base.posts.filter((p) => p.authorId !== "p3"),
    });
    expect(state.players.map((p) => p.done)).toEqual([true, true, false]);
  });

  it("「選び直す」で投稿し直している人は、done にしない（自分の投稿は送る）", () => {
    const state = stateFor("p2", {
      phase: "posting",
      postingEditingIds: new Set(["p2"]),
    });
    expect(state.players.map((p) => p.done)).toEqual([true, false, true]);
    expect(state.myPost).toEqual({ id: "post-b", reason: "理由-はると" });
  });
});

describe("roomStateFor: commenting", () => {
  it("自分の写真を除き、見せる順のまま、投稿者・撮った理由・コメントを入れずに送る", () => {
    expect(stateFor("p1", { phase: "commenting" }).photos).toEqual([
      { id: "post-b", authorId: null, reason: null, comments: [] },
      { id: "post-c", authorId: null, reason: null, comments: [] },
    ]);
  });

  it("自分が書いたコメントだけを、虫眼鏡の場所と一緒に、写真の ID ごとに送る", () => {
    expect(stateFor("p1", { phase: "commenting" }).myComments).toEqual({
      "post-b": {
        text: "コメント-あおい→はると",
        point: { x: 0.25, y: 0.75, size: "large" },
      },
      "post-c": { text: "コメント-あおい→ゆい", point: null },
    });
  });

  it("ほかの人の虫眼鏡の場所も、開かれるまで送らない", () => {
    expect(jsonFor("p2", { phase: "commenting" })).not.toContain("0.75");
  });

  it("最後の写真で「次へ」を押した人を done にする", () => {
    const state = stateFor("p2", { phase: "commenting" });
    expect(state.players.map((p) => p.done)).toEqual([true, false, false]);
  });

  const progress = (patch: Partial<RoomData>, viewer = "p1") =>
    stateFor(viewer, { phase: "commenting", ...patch }).players.map(
      (p) => p.commentingPhoto,
    );

  it("まだ書いている人が、自分の写真を除いて何枚目を書いているかを、全員に送る", () => {
    const expected = [
      // 書き終えた人
      null,
      { number: 2, total: 2 },
      // まだ知らせが届いていない人は 1 枚目
      { number: 1, total: 2 },
    ];
    // 観戦している人（w1）にも送る
    for (const viewer of ["p1", "p2", "p3", "w1"]) {
      expect(progress({}, viewer)).toEqual(expected);
    }
  });

  it("写真を出さなかった人は、全員の写真の中で数える", () => {
    const posts = base.posts.filter((p) => p.authorId !== "p2");
    expect(progress({ posts })[1]).toEqual({ number: 2, total: 2 });
  });

  it("見ていた写真が消えたら、次の知らせが届くまで 1 枚目にする", () => {
    const posts = base.posts.filter((p) => p.id !== "post-a");
    expect(progress({ posts })[1]).toEqual({ number: 1, total: 1 });
  });

  it.each(["lobby", "posting", "reveal", "result"] as const)(
    "%s では、何枚目かを送らない",
    (phase) => {
      expect(progress({ phase })).toEqual([null, null, null]);
    },
  );
});

describe("roomStateFor: アイデアハック（ホストの写真 1 枚だけ）", () => {
  const hostPost = base.posts.filter((p) => p.authorId === "p1");

  it("posting では、写真を出さない人をはじめから done にする", () => {
    const state = stateFor("p2", {
      phase: "posting",
      mode: "ideahack",
      posts: [],
    });
    expect(state.players.map((p) => p.done)).toEqual([false, true, true]);
  });

  it("ホストが投稿し終えたら、全員 done", () => {
    const state = stateFor("p2", {
      phase: "posting",
      mode: "ideahack",
      posts: hostPost,
    });
    expect(state.players.map((p) => p.done)).toEqual([true, true, true]);
  });

  it("commenting では、ホストにも自分の写真を出す", () => {
    expect(
      stateFor("p1", { phase: "commenting", mode: "ideahack", posts: hostPost })
        .photos,
    ).toEqual([
      { id: "post-a", authorId: "p1", reason: "理由-あおい", comments: [] },
    ]);
  });

  it("ほかの人には、投稿者と撮った理由を入れずに送る", () => {
    expect(
      stateFor("p2", { phase: "commenting", mode: "ideahack", posts: hostPost })
        .photos,
    ).toEqual([{ id: "post-a", authorId: null, reason: null, comments: [] }]);
  });
});

describe("roomStateFor: reveal", () => {
  // 2 枚目（post-c）を開いているところ。1 枚目（post-b）は開き終わっている
  const cursorAt = (openedComments: number, reasonRevealed: boolean) => ({
    phase: "reveal" as const,
    reveal: {
      photoIndex: 1,
      openedComments,
      reasonRevealed,
      awaitingReady: false,
    },
  });

  it("開き終わった写真は、投稿者・撮った理由・コメントを全部送る", () => {
    const [first] = stateFor("p1", cursorAt(0, false)).photos;
    expect(first).toEqual({
      id: "post-b",
      authorId: "p2",
      reason: "理由-はると",
      comments: [
        {
          id: "c1",
          authorId: "p1",
          text: "コメント-あおい→はると",
          point: { x: 0.25, y: 0.75, size: "large" },
          exclaimed: false,
          exclamations: 0,
        },
        {
          id: "c2",
          authorId: "p3",
          text: "コメント-ゆい→はると",
          point: null,
          exclaimed: false,
          exclamations: 0,
        },
      ],
    });
  });

  it("いまの写真は、開いたコメントだけを送り、ひっくり返すまで撮った理由と投稿者を送らない", () => {
    const before = stateFor("p2", cursorAt(0, false)).photos[1];
    expect(before).toEqual({
      id: "post-c",
      authorId: null,
      reason: null,
      comments: [],
    });
    const opened = stateFor("p2", cursorAt(1, false)).photos[1];
    expect(opened?.comments.map((c) => c.id)).toEqual(["c3"]);
    expect(opened?.reason).toBeNull();
    const flipped = stateFor("p2", cursorAt(1, true)).photos[1];
    expect(flipped?.authorId).toBe("p3");
    expect(flipped?.reason).toBe("理由-ゆい");
  });

  it("まだ開いていない写真は、投稿者・撮った理由・コメントを送らない（本人の撮った理由は除く）", () => {
    for (const viewer of ["p2", "p3"]) {
      const json = jsonFor(viewer, cursorAt(1, true));
      expect(json).not.toContain("理由-あおい");
      expect(json).not.toContain("コメント-はると→あおい");
    }
    const last = stateFor("p1", cursorAt(1, true)).photos[2];
    expect(last).toEqual({
      id: "post-a",
      authorId: "p1",
      reason: "理由-あおい",
      comments: [],
    });
  });

  it("いまの写真のコメントの数を、ホストが次のボタンを決めるために送る", () => {
    expect(stateFor("p1", cursorAt(0, false)).reveal).toEqual({
      photoIndex: 1,
      openedComments: 0,
      totalComments: 1,
      reasonRevealed: false,
      awaitingReady: false,
    });
  });

  it("いまの写真の「準備OK」を押した人を、done で全員に送る", () => {
    const state = stateFor("p1", {
      phase: "reveal",
      reveal: {
        photoIndex: 1,
        openedComments: 1,
        reasonRevealed: true,
        awaitingReady: true,
      },
      readyIds: new Set(["p2"]),
    });
    expect(state.reveal?.awaitingReady).toBe(true);
    expect(state.players.map((p) => p.done)).toEqual([false, true, false]);
  });

  it("書いた本人にも、開かれる前のコメントを myComments で送らない（reveal では使わない）", () => {
    expect(stateFor("p1", cursorAt(0, false)).myComments).toEqual({});
  });
});

describe("roomStateFor: result", () => {
  it("「もう一度」のあとの「準備OK」を押した人を、done で全員に送る", () => {
    const state = stateFor("p2", {
      phase: "result",
      awaitingNextGame: true,
      readyIds: new Set(["p1"]),
    });
    expect(state.awaitingNextGame).toBe(true);
    expect(state.players.map((p) => p.done)).toEqual([true, false, false]);
  });

  it("全員の写真の、投稿者・撮った理由・コメントを全部送る", () => {
    const json = jsonFor("p2", { phase: "result" });
    for (const reason of reasons) expect(json).toContain(reason.text);
    for (const comment of comments) expect(json).toContain(comment.text);
  });
});

describe("roomStateFor: ひっくり返し・結果のあいだに抜けた人（#149）", () => {
  // p2（はると）が抜けた。写真とコメントは残っている
  const left: Partial<RoomData> = {
    players: base.players.filter((p) => p.id !== "p2"),
    leftPlayers: [{ id: "p2", name: "はると", avatar: 1, avatarUrl: null }],
  };

  it.each(["reveal", "result"] as const)(
    "%s: 抜けた人は参加者に入れず、名前とアバターだけを leftPlayers で送る",
    (phase) => {
      const state = stateFor("p1", {
        ...left,
        phase,
        reveal:
          phase === "reveal"
            ? {
                photoIndex: 0,
                openedComments: 0,
                reasonRevealed: false,
                awaitingReady: false,
              }
            : null,
      });
      expect(state.players.map((p) => p.id)).toEqual(["p1", "p3"]);
      expect(state.leftPlayers).toEqual([
        { id: "p2", name: "はると", avatar: 1, avatarUrl: null },
      ]);
      expect(RoomStateSchema.safeParse(state).success).toBe(true);
    },
  );

  it("result: 抜けた人の写真・撮った理由・コメントも残して送る", () => {
    const state = stateFor("p1", { ...left, phase: "result" });
    const photo = state.photos.find((p) => p.authorId === "p2");
    expect(photo?.reason).toBe("理由-はると");
    expect(
      state.photos.flatMap((p) => p.comments).map((c) => c.authorId),
    ).toContain("p2");
  });
});

describe("roomStateFor: 観戦している人", () => {
  // 参加者ではない人
  const watcher = "w1";

  it("参加者でなければ watching にする。参加者は watching にしない", () => {
    expect(stateFor(watcher, {}).watching).toBe(true);
    expect(stateFor("p1", {}).watching).toBe(false);
  });

  it("lobby: 観戦している人を、参加を希望しているかと一緒に、全員に送る", () => {
    for (const viewer of ["p1", "p2", watcher, "w2"]) {
      expect(stateFor(viewer, {}).watchers).toEqual(base.watchers);
    }
  });

  it.each(["posting", "commenting", "reveal", "result"] as const)(
    "%s: 観戦している人は、自分のことだけを受け取る",
    (phase) => {
      expect(stateFor("p1", { phase }).watchers).toEqual([]);
      expect(stateFor(watcher, { phase }).watchers).toEqual([base.watchers[0]]);
    },
  );

  it.each(["lobby", "posting", "commenting"] as const)(
    "%s: 写真を送らない",
    (phase) => {
      expect(stateFor(watcher, { phase }).photos).toEqual([]);
    },
  );

  it("posting と commenting でも、みんなが終えたかは送る", () => {
    const done = (phase: Phase) =>
      stateFor(watcher, {
        phase,
        postingEditingIds: new Set(["p3"]),
      }).players.map((p) => p.done);
    expect(done("posting")).toEqual([true, true, false]);
    expect(done("commenting")).toEqual([true, false, false]);
  });

  it("commenting: 撮った理由・コメントも送らない", () => {
    const json = jsonFor(watcher, { phase: "commenting" });
    for (const reason of reasons) expect(json).not.toContain(reason.text);
    for (const comment of comments) expect(json).not.toContain(comment.text);
  });

  it("reveal: 参加者と同じく、開いたところまでを送る", () => {
    const patch = {
      phase: "reveal" as const,
      reveal: {
        photoIndex: 1,
        openedComments: 1,
        reasonRevealed: false,
        awaitingReady: false,
      },
    };
    const photos = stateFor(watcher, patch).photos;
    expect(photos.map((p) => p.id)).toEqual(["post-b", "post-c", "post-a"]);
    expect(photos[1]?.comments.map((c) => c.id)).toEqual(["c3"]);
    expect(photos[1]?.reason).toBeNull();
    expect(photos[2]?.reason).toBeNull();
  });

  it("result: 全員の写真を全部送る", () => {
    const json = jsonFor(watcher, { phase: "result" });
    for (const reason of reasons) expect(json).toContain(reason.text);
  });

  it("自分の投稿・自分のコメントはない", () => {
    const state = stateFor(watcher, { phase: "commenting" });
    expect(state.myPost).toBeNull();
    expect(state.myComments).toEqual({});
  });
});

describe("roomStateFor: Discord の部屋", () => {
  it("Discord の部屋の設定を、そのまま送る。Web 版の部屋では null", () => {
    const discord = {
      canPost: true,
      postToChannel: false,
      botInGuild: false,
      botPermissions: null,
    };
    expect(stateFor("p2", { discord }).discord).toEqual(discord);
    expect(stateFor("p2", {}).discord).toBeNull();
  });

  it("Discord のアイコンの URL を送る", () => {
    const url = "https://cdn.discordapp.com/avatars/1/abc.png?size=64";
    const players = base.players.map((p) =>
      p.id === "p1" ? { ...p, avatarUrl: url } : p,
    );
    expect(stateFor("p2", { players }).players[0]?.avatarUrl).toBe(url);
  });
});

describe("「！」（カジュアルだけ）", () => {
  // post-b には c1（p1 が書いた）・c2（p3 が書いた）の順に開く。c2 のほうに「！」が多い
  const exclaimed = base.comments.map((c) => ({
    ...c,
    exclaimedBy: c.id === "c2" ? ["p1", "p2"] : c.id === "c1" ? ["p3"] : [],
  }));
  const photoB = (viewer: string, patch: Partial<RoomData>) =>
    stateFor(viewer, { comments: exclaimed, ...patch }).photos.find(
      (p) => p.id === "post-b",
    );
  const reveal = {
    photoIndex: 1,
    openedComments: 0,
    reasonRevealed: false,
    awaitingReady: false,
  };

  it("reveal では、開いた順のまま（数で並べ替えず）、数と、自分がつけたかを送る", () => {
    const comments = photoB("p1", { phase: "reveal", reveal })?.comments;
    expect(comments?.map((c) => [c.id, c.exclaimed, c.exclamations])).toEqual([
      ["c1", false, 1],
      ["c2", true, 2],
    ]);
  });

  it("result では、写真ごとに「！」の多い順に並べ、数を送る", () => {
    const comments = photoB("p3", { phase: "result" })?.comments;
    expect(comments?.map((c) => [c.id, c.exclaimed, c.exclamations])).toEqual([
      ["c2", false, 2],
      ["c1", true, 1],
    ]);
  });

  it("result で同じ数なら、開いた順のまま", () => {
    const comments = photoB("p1", {
      phase: "result",
      comments: base.comments.map((c) => ({ ...c, exclaimedBy: ["p2"] })),
    })?.comments;
    expect(comments?.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("誰がつけたかは送らない", () => {
    for (const patch of [
      { phase: "reveal", reveal },
      { phase: "result" },
    ] as const) {
      expect(jsonFor("p1", { ...patch, comments: exclaimed })).not.toContain(
        "exclaimedBy",
      );
    }
  });

  it.each(["icebreak", "ideahack"] as const)(
    "%s: result でも数を送らない",
    (mode) => {
      const comments = photoB("p1", {
        phase: "result",
        mode,
        comments: base.comments,
      })?.comments;
      expect(comments?.map((c) => [c.id, c.exclamations])).toEqual([
        ["c1", null],
        ["c2", null],
      ]);
    },
  );

  describe("canExclaim", () => {
    // 1 枚目（post-b）のコメント（c1・c2）を全部開いて、「みんなのコメントへ」を押したところ
    const room: RoomData = {
      ...base,
      phase: "reveal",
      reveal: {
        photoIndex: 0,
        openedComments: 2,
        reasonRevealed: true,
        awaitingReady: true,
      },
    };

    it("ほかの人のコメントにつけられる（撮った人も）", () => {
      expect(canExclaim("p2", "c1", room)).toBe(true);
      expect(canExclaim("p3", "c1", room)).toBe(true);
    });

    it("自分のコメントにはつけられない", () => {
      expect(canExclaim("p1", "c1", room)).toBe(false);
    });

    it("コメントを 1 件ずつ開いているあいだは、開いたコメントにもつけられない", () => {
      const opening = {
        ...room,
        reveal: {
          photoIndex: 0,
          openedComments: 2,
          reasonRevealed: true,
          awaitingReady: false,
        },
      };
      expect(canExclaim("p2", "c1", opening)).toBe(false);
      expect(canExclaim("p1", "c2", opening)).toBe(false);
    });

    it("次の写真のコメントと、ないコメントにはつけられない", () => {
      expect(canExclaim("p2", "c3", room)).toBe(false);
      expect(canExclaim("p2", "nothing", room)).toBe(false);
    });

    it("前の写真のコメントには、次の写真に進んだあとでもつけられる", () => {
      expect(canExclaim("p1", "c2", { ...room, reveal })).toBe(true);
    });

    it("カジュアル以外のモードと、reveal 以外ではつけられない", () => {
      expect(canExclaim("p2", "c1", { ...room, mode: "icebreak" })).toBe(false);
      expect(canExclaim("p2", "c1", { ...room, mode: "ideahack" })).toBe(false);
      expect(canExclaim("p2", "c1", { ...room, phase: "result" })).toBe(false);
      expect(canExclaim("p2", "c1", { ...room, phase: "commenting" })).toBe(
        false,
      );
    });
  });
});
