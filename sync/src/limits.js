// Who a request counts as, for every per-address limit, and the limit on new profiles.
//
// An IPv6 connection gets a whole /64 network, and can use a new address from it for every request, so
// IPv6 callers are counted by that network. IPv4 callers are counted by their address.

/** The network an address is counted under: an IPv4 address as it is, an IPv6 one as its first 64 bits. */
export function network(ip) {
  const text = String(ip ?? "").trim().toLowerCase().replace(/%.*$/, "");
  if (!text.includes(":")) return text || "unknown";
  // IPv4 written as IPv6 (::ffff:192.0.2.1): the IPv4 address, or everyone behind it would share one network.
  const v4 = text.match(/^(?:::|(?:0{1,4}:){5})ffff:(?:0:)?(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return v4[1];
  const [head, tail] = text.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    // An IPv4 ending ("64:ff9b::192.0.2.1") stands for two groups.
    const end = tail ? tail.split(":").flatMap((g) => (g.includes(".") ? ["0", "0"] : [g])) : [];
    while (groups.length + end.length < 8) groups.push("0");
    groups.push(...end);
  }
  return `${groups.slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(":")}::/64`;
}

export const callerOf = (request) => network(request.headers.get("CF-Connecting-IP"));

/** New profiles one network can make in each clock hour: a household or two, not a script making up keys. */
export const NEW_PROFILES_PER_HOUR = 5;
const HOUR_MS = 3600_000;

/**
 * Count one new profile for this network. Returns 0 if it may go ahead, else the seconds until it may
 * try again. Cloudflare's own limiter only counts over a minute at most, so this is a row in the
 * database: how many, when it ends, and a hash that can't be turned back into an address without the
 * ADMIN_TOKEN secret, which isn't in the database. The hash changes every hour, and rows are deleted once
 * their hour is over (here, and by the hourly clean-up).
 */
export async function countNewProfile(env, request, hash, now) {
  const hour = Math.floor(now / HOUR_MS);
  const ends = (hour + 1) * HOUR_MS;
  const net = await hash(`tm-new:${env.ADMIN_TOKEN ?? ""}:${hour}:${callerOf(request)}`);
  const [, counted] = await env.DB.batch([
    env.DB.prepare("DELETE FROM new_profiles WHERE ends <= ?").bind(now),
    env.DB.prepare("INSERT INTO new_profiles (net, n, ends) VALUES (?, 1, ?) ON CONFLICT(net) DO UPDATE SET n = n + 1 WHERE n < ?").bind(net, ends, NEW_PROFILES_PER_HOUR),
  ]);
  return (counted.meta?.changes ?? 0) > 0 ? 0 : Math.max(60, Math.ceil((ends - now) / 1000));
}
