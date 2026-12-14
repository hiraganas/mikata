import type { Player } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { hostFirst } from "./PlayerBadges";

const player = (id: string, isHost = false): Player => ({
  id,
  name: id,
  isHost,
  avatar: 0,
  avatarUrl: null,
  connected: true,
  done: false,
  commentingPhoto: null,
});

const ids = (players: Player[]) => players.map((p) => p.id);

describe("hostFirst", () => {
  it("ホストを一番上にし、ほかは入った順のまま並べる", () => {
    const players = [player("a"), player("b"), player("c", true), player("d")];
    expect(ids(hostFirst(players))).toEqual(["c", "a", "b", "d"]);
  });

  it("ホストがはじめから一番上なら、並びを変えない", () => {
    const players = [player("a", true), player("b"), player("c")];
    expect(ids(hostFirst(players))).toEqual(["a", "b", "c"]);
  });

  it("元の配列は書き換えない", () => {
    const players = [player("a"), player("b", true)];
    hostFirst(players);
    expect(ids(players)).toEqual(["a", "b"]);
  });

  it("ホストがいないときと、空のときも並べられる", () => {
    expect(ids(hostFirst([player("a"), player("b")]))).toEqual(["a", "b"]);
    expect(hostFirst([])).toEqual([]);
  });
});
