import { beforeAll, describe, expect, it, vi } from "vitest";

const HOUR = 60 * 60_000;
const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
// folder -> files (Supabase lists one level at a time; folders have no id)
const tree: Record<string, { name: string; id: string | null; created_at: string | null }[]> = {
  pending: [{ name: "s1", id: null, created_at: null }, { name: "s2", id: null, created_at: null }, { name: "s3", id: null, created_at: null }],
  "pending/s1": [{ name: "fresh.stl", id: "1", created_at: ago(2) }, { name: "abandoned.stl", id: "2", created_at: ago(30) }],
  "pending/s2": [{ name: "linked.stl", id: "3", created_at: ago(30) }],
  "pending/s3": [{ name: "linked-old.stl", id: "4", created_at: ago(176) }],
  enquiries: [{ name: "3DP-1", id: null, created_at: null }, { name: "3DP-2", id: null, created_at: null }],
  "enquiries/3DP-1": [{ name: "new.stl", id: "5", created_at: ago(166) }],
  "enquiries/3DP-2": [{ name: "old.stl", id: "6", created_at: ago(169) }],
};
const removed: string[] = [];

vi.mock("@/lib/supabase", () => {
  const bucket = {
    list: async (folder: string) => ({ data: tree[folder] ?? [], error: null }),
    remove: async (paths: string[]) => (removed.push(...paths), { error: null }),
  };
  const linked = ["pending/s2/linked.stl", "pending/s3/linked-old.stl"];
  const query = { select: () => query, in: async (_c: string, paths: string[]) => ({ data: paths.filter((p) => linked.includes(p)).map((storage_path) => ({ storage_path })), error: null }) };
  return { getSupabaseAdmin: () => ({ storage: { from: () => bucket }, from: () => query }) };
});

let GET: (r: Request) => Promise<Response>;

beforeAll(async () => {
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "x", CRON_SECRET: "s3cret" });
  ({ GET } = await import("./route"));
});

describe("upload cleanup", () => {
  it("refuses requests without the cron secret", async () => {
    expect((await GET(new Request("http://x/api/cron/cleanup-uploads"))).status).toBe(401);
  });

  it("deletes abandoned uploads after a day and every file 7 days after upload", async () => {
    const res = await GET(new Request("http://x/api/cron/cleanup-uploads", { headers: { Authorization: "Bearer s3cret" } }));
    expect(res.status).toBe(200);
    expect(removed.sort()).toEqual(["enquiries/3DP-2/old.stl", "pending/s1/abandoned.stl", "pending/s3/linked-old.stl"]);
    expect(await res.json()).toEqual({ removed: 1, expired: 2, retentionDays: 7 });
  });
});
