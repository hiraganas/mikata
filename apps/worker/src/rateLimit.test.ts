import { describe, expect, it } from "vitest";
import { clientKey } from "./rateLimit";

describe("clientKey", () => {
  it("IPv4 は、アドレスごとに分ける", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("203.0.113.8")).not.toBe(clientKey("203.0.113.7"));
  });

  it("IPv6 は、/64（先頭の 4 区切り）が同じならまとめる", () => {
    const key = clientKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    expect(key).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:2::1")).toBe(key);
    expect(clientKey("2001:DB8:1:2:0:0:0:9")).toBe(key);
    expect(clientKey("2001:db8:1:3::1")).not.toBe(key);
  });

  it("IPv6 の :: で省かれた区切りを、0 に戻してから比べる", () => {
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientKey("2001:db8:0:0:1:2:3:4")).toBe("2001:db8:0:0::/64");
    expect(clientKey("::1")).toBe("0:0:0:0::/64");
  });

  it("IP アドレスがなければ、みんな同じキーにする", () => {
    expect(clientKey(undefined)).toBe("unknown");
    expect(clientKey("")).toBe("unknown");
  });
});
