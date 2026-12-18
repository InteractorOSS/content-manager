import type { TenantDb } from "@/lib/tenant-db";
import { checkNetworkRules } from "@/lib/social/network-rules";
import { socialPostParts } from "@/lib/social/parts";
import { DRAFT_NETWORK_LABELS, isDraftNetwork } from "@/lib/social/destinations";

// Share on publish: when an organization turns on `social_share_on_publish`,
// publishing a blog post also sends that post's social copy.
//
// Publishing the post is the approval. Someone with content:publish could
// already send social copy straight out ("Publish now" on the social queue), so
// this grants nothing new; it only saves the second trip. What it sends:
//
//  - a draft of the post with copy and at least one destination: approved
//    (with an approval record saying so) and queued;
//  - copy already approved without a time: queued;
//  - copy with a time of its own keeps that time.
//
// What it leaves alone, and says why: copy with no text, copy with no
// destination, copy that breaks a network's rules (too long, missing a
// picture Instagram needs, …) and anything already in review, rejected or
// sent. Those stay where they are for a person to deal with.
//
// Run it after syncPostSocialDelivery, so the copy already carries the post's
// link and its destinations.

export type SocialShareSkip = {
  network: string;
  label: string;
  reason: string;
};

export type SocialShareResult = {
  /** Whether the organization has share on publish turned on. */
  enabled: boolean;
  /** Social posts queued to go out now. */
  sending: { id: string; network: string; label: string }[];
  /** Social posts queued for a later time they already had. */
  scheduled: { id: string; network: string; label: string; scheduled_at: string }[];
  /** Copy of this post that was not sent, with the reason. */
  skipped: SocialShareSkip[];
};

type CopyRow = {
  id: string;
  network: string | null;
  body: string;
  parts: unknown;
  media: unknown;
  status: string;
  scheduled_at: Date | null;
  targets: { channel_id: string; body_override: string | null; media_override: unknown }[];
};

function labelFor(network: string | null): string {
  return network && isDraftNetwork(network) ? DRAFT_NETWORK_LABELS[network] : network || "Social";
}

/** Statuses this step may move on. Anything else is in someone's hands already. */
const SHAREABLE = new Set(["draft", "approved"]);

export async function shareSocialOnPublish(
  db: TenantDb,
  input: { postId: string; enabled: boolean; actorUserId: string; now?: Date }
): Promise<SocialShareResult> {
  const result: SocialShareResult = { enabled: input.enabled, sending: [], scheduled: [], skipped: [] };
  if (!input.enabled) return result;
  const now = input.now ?? new Date();

  const copies = (await db.socialPost.findMany({
    where: { source_post_id: input.postId, status: { in: [...SHAREABLE] } },
    orderBy: { inserted_at: "asc" },
    select: {
      id: true,
      network: true,
      body: true,
      parts: true,
      media: true,
      status: true,
      scheduled_at: true,
      targets: { select: { channel_id: true, body_override: true, media_override: true } },
    },
  })) as CopyRow[];

  for (const copy of copies) {
    const network = copy.network ?? "";
    const label = labelFor(copy.network);
    const skip = (reason: string) => result.skipped.push({ network, label, reason });

    if (!copy.body.trim()) {
      skip("No copy written yet.");
      continue;
    }
    if (copy.targets.length === 0) {
      skip("No account chosen to post to.");
      continue;
    }

    const thread = socialPostParts(copy);
    const overrides: Record<string, string> = {};
    const mediaOverrides: Record<string, unknown> = {};
    for (const t of copy.targets) {
      if (t.body_override) overrides[t.channel_id] = t.body_override;
      mediaOverrides[t.channel_id] = t.media_override;
    }
    const violations = await checkNetworkRules(
      db,
      copy.targets.map((t) => t.channel_id),
      thread.body,
      overrides,
      copy.media,
      mediaOverrides,
      thread.parts
    );
    if (violations.length > 0) {
      skip(violations.map((v) => v.message).join(" "));
      continue;
    }

    const later = copy.scheduled_at && copy.scheduled_at > now ? copy.scheduled_at : null;
    const fromDraft = copy.status === "draft";
    // Conditional on the status read above, so a person submitting or sending
    // the same copy at this moment wins and nothing is queued twice.
    const moved = await db.socialPost.updateMany({
      where: { id: copy.id, status: copy.status },
      data: {
        status: "scheduled",
        scheduled_at: later ?? now,
        ...(fromDraft && {
          approved_at: now,
          approved_by_id: input.actorUserId,
          rejection_reason: null,
        }),
      },
    });
    if (moved.count === 0) continue;

    if (fromDraft) {
      await db.socialPostApproval.create({
        data: {
          post_id: copy.id,
          reviewer_id: input.actorUserId,
          action: "approved",
          comments: "Approved by publishing the post (share on publish is on).",
        },
      });
    }

    if (later) {
      result.scheduled.push({ id: copy.id, network, label, scheduled_at: later.toISOString() });
    } else {
      result.sending.push({ id: copy.id, network, label });
    }
  }

  return result;
}

/** One sentence for the writer about what publishing did on social, or null when it did nothing worth saying. */
export function describeSocialShare(result: SocialShareResult): string | null {
  if (!result.enabled) return null;
  const parts: string[] = [];
  if (result.sending.length > 0) {
    parts.push(`Sharing on ${result.sending.map((s) => s.label).join(", ")}.`);
  }
  if (result.scheduled.length > 0) {
    parts.push(`${result.scheduled.map((s) => s.label).join(", ")} will go out at the time already set.`);
  }
  if (result.skipped.length > 0) {
    parts.push(`Not shared: ${result.skipped.map((s) => `${s.label} (${s.reason.replace(/\.$/, "")})`).join("; ")}.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
