-- Whether publishing a post also sends its social copy (approved and queued
-- at publish time). Off for every existing organization.
ALTER TABLE "organizations" ADD COLUMN "social_share_on_publish" BOOLEAN NOT NULL DEFAULT false;
