"use client";

// 类别交给哪个团队（API-VOC-019）：管理员是小下拉，改了以后这类问题新建的事项都交给新团队（已有的事项不动）；组长只看。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { VOC_TEAMS, VOC_TEAM_LABEL, type VocCategoryRef, type VocTeam } from "@/contracts/voc";
import { errorText } from "@/lib/api";
import { cn } from "@/lib/utils";
import { vocApi } from "./voc-api";

export function TeamSelect({ category, team, canManage, className }: { category: VocCategoryRef; team: VocTeam; canManage?: boolean; className?: string }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (next: VocTeam) => vocApi.put<VocCategoryRef>("/api/v1/voc/teams", { categoryId: category.id, team: next }),
    onSuccess: (r) => {
      toast.success(`「${r.name}」以后交给${VOC_TEAM_LABEL[r.team]}`);
      qc.invalidateQueries({ queryKey: ["voc"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  if (!canManage) return <span className={cn("text-sm text-muted-foreground", className)}>{VOC_TEAM_LABEL[team]}</span>;
  return (
    <Select value={save.isPending && save.variables ? save.variables : team} onValueChange={(v) => v !== team && save.mutate(v as VocTeam)} disabled={save.isPending}>
      <SelectTrigger size="sm" aria-label={`「${category.name}」交给哪个团队`} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {VOC_TEAMS.map((t) => (
          <SelectItem key={t} value={t}>
            {VOC_TEAM_LABEL[t]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
