const BASE_URL = process.env.LANGFUSE_BASE_URL || "http://localhost:3000";

function authHeader() {
  const creds = Buffer.from(`${process.env.LANGFUSE_PUBLIC_KEY}:${process.env.LANGFUSE_SECRET_KEY}`).toString(
    "base64"
  );
  return `Basic ${creds}`;
}

export async function langfuseFetch<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}/api/public${path}`, {
    headers: { Authorization: authHeader() },
  });
  if (!res.ok) throw new Error(`Langfuse ${res.status}: ${await res.text()}`);
  return res.json();
}

/** Son N günün başlangıç tarihini ISO string olarak döner */
export function fromDaysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString();
}

/** DD/MM/YYYY formatına çevirir */
export function toDMY(isoDate: string) {
  const d = new Date(isoDate);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
