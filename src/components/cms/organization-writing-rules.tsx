"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useMe } from "@/hooks/use-me";
import { getOrganization, updateOrganization } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MANAGE_ROLES = ["owner", "admin"];
/** Matches the PATCH /api/organizations/[id] limit. */
const MAX_LENGTH = 4000;

const PLACEHOLDER = [
  "- Link at least 3 related posts from this site in every new post.",
  "- After a post is published, draft a LinkedIn post for our company page with the post's link, and ask before posting it.",
].join("\n");

/**
 * The active organization's writing rules: house rules every AI client
 * (Claude through the CMS connector or plugin) follows when it writes for
 * this organization. Served to clients by whoami as `writing_rules`.
 */
export function OrganizationWritingRules() {
  const queryClient = useQueryClient();
  const { me, currentOrg } = useMe();
  const orgId = currentOrg?.id ?? me?.organization_id ?? null;
  const canManage = MANAGE_ROLES.includes(currentOrg?.role ?? "");

  // Same query key as the General card, so the page reads the org once.
  const { data: org } = useQuery({
    queryKey: ["organization", orgId],
    queryFn: () => getOrganization(orgId as string),
    enabled: !!orgId,
  });

  const saved = org?.writing_rules ?? "";
  const [rules, setRules] = useState("");
  useEffect(() => {
    setRules(saved);
  }, [saved, orgId]);

  const save = useMutation({
    mutationFn: () => updateOrganization(orgId as string, { writing_rules: rules }),
    onSuccess: (updated) => {
      setRules(updated.writing_rules ?? "");
      queryClient.invalidateQueries({ queryKey: ["organization", orgId] });
      toast.success("Writing rules saved");
    },
    onError: (e: Error) => {
      toast.error(e.message || "Could not save the writing rules. Try again.");
    },
  });

  if (!orgId || !org) return null;

  const dirty = rules !== saved;
  const tooLong = rules.length > MAX_LENGTH;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Writing rules</CardTitle>
        <CardDescription>
          House rules Claude follows whenever it writes a post for this organization, on top of the
          CMS&apos;s own writing guidance. Write them in plain words. Claude still asks before it
          publishes or posts anything.
          {!canManage && " Only an owner or admin can change them."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!dirty || tooLong) return;
            save.mutate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="org-writing-rules">Rules</Label>
            <Textarea
              id="org-writing-rules"
              value={rules}
              rows={8}
              placeholder={PLACEHOLDER}
              onChange={(e) => setRules(e.target.value)}
              disabled={!canManage || save.isPending}
              aria-describedby="org-writing-rules-help"
            />
            <p
              id="org-writing-rules-help"
              className={tooLong ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            >
              {rules.length} / {MAX_LENGTH} characters. Leave empty for none.
            </p>
          </div>

          {canManage && (
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-0"
                disabled={!dirty || save.isPending}
                onClick={() => setRules(saved)}
              >
                Reset
              </Button>
              <Button
                type="submit"
                className="min-h-11 sm:min-h-0"
                disabled={!dirty || tooLong || save.isPending}
              >
                {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Save rules
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
