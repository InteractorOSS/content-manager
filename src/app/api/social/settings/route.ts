import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermissionApi } from "@/lib/guard";

// Organization-wide social settings. One for now: share on publish, which
// makes publishing a post also send its social copy (src/lib/post-social-share.ts).

export async function GET(req: NextRequest) {
  const { actor, error } = await requirePermissionApi(req, "content:view");
  if (error) return error;
  if (!actor.organizationId) {
    return NextResponse.json({ error: "No organization selected." }, { status: 400 });
  }

  const org = await prisma.organization.findUnique({
    where: { id: actor.organizationId },
    select: { social_share_on_publish: true },
  });
  return NextResponse.json({
    data: { share_on_publish: org?.social_share_on_publish ?? false },
  });
}

/**
 * Turning it on lets every publish send social copy without its own review, so
 * it takes the same permission that can already send social copy directly.
 */
export async function PATCH(req: NextRequest) {
  const { actor, error } = await requirePermissionApi(req, "content:publish");
  if (error) return error;
  if (!actor.organizationId) {
    return NextResponse.json({ error: "No organization selected." }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as { share_on_publish?: unknown };
  if (typeof body.share_on_publish !== "boolean") {
    return NextResponse.json({ error: "share_on_publish must be true or false." }, { status: 400 });
  }

  const org = await prisma.organization.update({
    where: { id: actor.organizationId },
    data: { social_share_on_publish: body.share_on_publish },
    select: { social_share_on_publish: true },
  });
  return NextResponse.json({ data: { share_on_publish: org.social_share_on_publish } });
}
