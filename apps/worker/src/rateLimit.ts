// IP アドレスごとの回数の制限（Workers Rate Limiting。上限は wrangler.jsonc の ratelimits）で使う関数。
// Worker（index.ts）から使う。決まりごとは apps/worker/CLAUDE.md の「送りすぎの制限」にある

/**
 * 回数を数えるときに、送ってきた人を見分けるキー。アカウントがないので、IP アドレス（CF-Connecting-IP）を使う。
 * IPv6 は、1 つの契約に /64（先頭の 4 区切り）がまるごと割り当てられ、その中のアドレスを自由に変えられるので、/64 でまとめる。
 * Cloudflare を通っていれば必ず付いているので、なければみんな同じキーにする
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  // "::" は、0 の区切りを省いたもの。省いた分を戻してから、先頭の 4 区切りを取る
  const [head = "", tail] = ip.toLowerCase().split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail ? tail.split(":") : [];
  const omitted = Math.max(0, 8 - left.length - right.length);
  const groups = [
    ...left,
    ...Array.from({ length: omitted }, () => "0"),
    ...right,
  ];
  return `${groups.slice(0, 4).join(":")}::/64`;
}
