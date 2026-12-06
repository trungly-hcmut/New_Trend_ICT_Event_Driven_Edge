export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });

export function authorized(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key") ?? request.headers.get("x-admin-key");
  return Boolean(env.ADMIN_KEY) && key === env.ADMIN_KEY;
}

export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

// Lượt đo Globalping không tính vào số liệu dashboard.
export const NOT_PROBE = "(run_id IS NULL OR run_id NOT LIKE 'probe-%')";
