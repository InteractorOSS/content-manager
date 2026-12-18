import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantDb } from "@/lib/tenant-db";

const checkNetworkRules = vi.fn();
vi.mock("@/lib/social/network-rules", () => ({
  checkNetworkRules: (...args: unknown[]) => checkNetworkRules(...args),
}));

import { describeSocialShare, shareSocialOnPublish } from "./post-social-share";

type Copy = {
  id: string;
  network: string | null;
  body: string;
  parts: unknown;
  media: unknown;
  status: string;
  scheduled_at: Date | null;
  targets: { channel_id: string; body_override: string | null; media_override: unknown }[];
};

const NOW = new Date("2026-12-17T12:00:00Z");
const target = (channel_id = "ch-1") => ({ channel_id, body_override: null, media_override: null });
const copy = (over: Partial<Copy>): Copy => ({
  id: "s1",
  network: "linkedin",
  body: "Read the new post",
  parts: null,
  media: null,
  status: "draft",
  scheduled_at: null,
  targets: [target()],
  ...over,
});

function fakeDb(copies: Copy[], opts: { lost?: string[] } = {}) {
  const db = {
    socialPost: {
      findMany: vi.fn(async ({ where }: { where: { status: { in: string[] } } }) =>
        copies.filter((c) => where.status.in.includes(c.status))
      ),
      updateMany: vi.fn(async ({ where }: { where: { id: string } }) => ({
        count: opts.lost?.includes(where.id) ? 0 : 1,
      })),
    },
    socialPostApproval: { create: vi.fn(async () => ({})) },
  };
  return db as typeof db & TenantDb;
}

const share = (db: TenantDb, enabled = true) =>
  shareSocialOnPublish(db, { postId: "p1", enabled, actorUserId: "u1", now: NOW });

beforeEach(() => {
  checkNetworkRules.mockReset();
  checkNetworkRules.mockResolvedValue([]);
});

describe("shareSocialOnPublish", () => {
  it("does nothing while the organization has it turned off", async () => {
    const db = fakeDb([copy({})]);
    const result = await share(db, false);
    expect(result).toEqual({ enabled: false, sending: [], scheduled: [], skipped: [] });
    expect(db.socialPost.findMany).not.toHaveBeenCalled();
  });

  it("approves a ready draft, queues it for now and records who approved it", async () => {
    const db = fakeDb([copy({})]);
    const result = await share(db);

    expect(result.sending).toEqual([{ id: "s1", network: "linkedin", label: "LinkedIn" }]);
    expect(db.socialPost.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", status: "draft" },
      data: {
        status: "scheduled",
        scheduled_at: NOW,
        approved_at: NOW,
        approved_by_id: "u1",
        rejection_reason: null,
      },
    });
    expect(db.socialPostApproval.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ post_id: "s1", reviewer_id: "u1", action: "approved" }),
    });
  });

  it("queues copy that was already approved without a second approval", async () => {
    const db = fakeDb([copy({ status: "approved" })]);
    const result = await share(db);

    expect(result.sending).toHaveLength(1);
    expect(db.socialPost.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", status: "approved" },
      data: { status: "scheduled", scheduled_at: NOW },
    });
    expect(db.socialPostApproval.create).not.toHaveBeenCalled();
  });

  it("keeps a time the copy already had", async () => {
    const later = new Date("2026-12-18T09:00:00Z");
    const db = fakeDb([copy({ scheduled_at: later })]);
    const result = await share(db);

    expect(result.sending).toEqual([]);
    expect(result.scheduled).toEqual([
      { id: "s1", network: "linkedin", label: "LinkedIn", scheduled_at: later.toISOString() },
    ]);
    expect(db.socialPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scheduled_at: later }) })
    );
  });

  it("sends a time already past right away", async () => {
    const db = fakeDb([copy({ scheduled_at: new Date("2026-12-01T00:00:00Z") })]);
    const result = await share(db);
    expect(result.sending).toHaveLength(1);
    expect(result.scheduled).toEqual([]);
  });

  it("leaves copy with no text or no account as a draft, and says why", async () => {
    const db = fakeDb([
      copy({ id: "empty", network: "twitter", body: "   " }),
      copy({ id: "nowhere", network: "facebook", targets: [] }),
    ]);
    const result = await share(db);

    expect(result.sending).toEqual([]);
    expect(result.skipped).toEqual([
      { network: "twitter", label: "X", reason: "No copy written yet." },
      { network: "facebook", label: "Facebook", reason: "No account chosen to post to." },
    ]);
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it("leaves copy that breaks a network's rules as a draft", async () => {
    checkNetworkRules.mockResolvedValue([
      { code: "char_limit", channel_id: "ch-1", message: "X allows 280 characters." },
    ]);
    const db = fakeDb([copy({ network: "twitter" })]);
    const result = await share(db);

    expect(result.skipped).toEqual([{ network: "twitter", label: "X", reason: "X allows 280 characters." }]);
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it("never touches copy in review, rejected or already sent", async () => {
    const db = fakeDb([
      copy({ id: "review", status: "pending_review" }),
      copy({ id: "no", status: "rejected" }),
      copy({ id: "done", status: "published" }),
    ]);
    const result = await share(db);
    expect(result).toEqual({ enabled: true, sending: [], scheduled: [], skipped: [] });
    expect(db.socialPost.updateMany).not.toHaveBeenCalled();
  });

  it("drops copy someone else moved at the same moment, without approving it", async () => {
    const db = fakeDb([copy({})], { lost: ["s1"] });
    const result = await share(db);
    expect(result.sending).toEqual([]);
    expect(db.socialPostApproval.create).not.toHaveBeenCalled();
  });
});

describe("describeSocialShare", () => {
  it("says nothing when sharing is off or nothing happened", () => {
    expect(describeSocialShare({ enabled: false, sending: [], scheduled: [], skipped: [] })).toBeNull();
    expect(describeSocialShare({ enabled: true, sending: [], scheduled: [], skipped: [] })).toBeNull();
  });

  it("names what is going out and what was left behind", () => {
    expect(
      describeSocialShare({
        enabled: true,
        sending: [
          { id: "a", network: "linkedin", label: "LinkedIn" },
          { id: "b", network: "slack", label: "Slack" },
        ],
        scheduled: [],
        skipped: [{ network: "twitter", label: "X", reason: "No copy written yet." }],
      })
    ).toBe("Sharing on LinkedIn, Slack. Not shared: X (No copy written yet).");
  });
});
