// Palette adapted from T3 Code (MIT).
import { BugIcon, FileTextIcon, FolderCodeIcon, FolderIcon, LightbulbIcon, NotebookPenIcon } from "lucide-react";
import { cn } from "~/lib/utils";

const PROJECT_ICON_COLORS = [
  "text-red-600 dark:text-red-400",
  "text-orange-600 dark:text-orange-400",
  "text-amber-700 dark:text-amber-400",
  "text-lime-700 dark:text-lime-400",
  "text-green-700 dark:text-green-400",
  "text-emerald-700 dark:text-emerald-400",
  "text-teal-700 dark:text-teal-400",
  "text-cyan-700 dark:text-cyan-400",
  "text-sky-700 dark:text-sky-400",
  "text-blue-600 dark:text-blue-400",
  "text-indigo-600 dark:text-indigo-400",
  "text-violet-600 dark:text-violet-400",
  "text-purple-600 dark:text-purple-400",
  "text-fuchsia-600 dark:text-fuchsia-400",
  "text-pink-600 dark:text-pink-400",
  "text-rose-600 dark:text-rose-400",
] as const;

function projectColorClass(name: string): string {
  const seed = name.normalize("NFKC").trim().toLocaleLowerCase("en-US") || "project";
  let index = 0;
  for (const glyph of seed) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % PROJECT_ICON_COLORS.length;
  }
  return PROJECT_ICON_COLORS[index] ?? PROJECT_ICON_COLORS[0];
}

// 按显示名选图标，未分类的项目继续使用稳定配色。
const categories = [
  [/代码|开发|编程|\b(code|development)\b/i, FolderCodeIcon, "text-blue-600 dark:text-blue-400"],
  [/问题|故障|排查|\b(bugs?|issues?)\b/i, BugIcon, "text-rose-600 dark:text-rose-400"],
  [/文档|资料|\bdocs?\b/i, FileTextIcon, "text-violet-600 dark:text-violet-400"],
  [/经验|总结|灵感|\bideas?\b/i, LightbulbIcon, "text-amber-700 dark:text-amber-400"],
  [/记录|笔记|\bnotes?\b/i, NotebookPenIcon, "text-teal-700 dark:text-teal-400"],
] as const;

export function ProjectIcon({ name, className }: { name: string; className?: string }) {
  const category = categories.find(([pattern]) => pattern.test(name));
  const Icon = category?.[1] ?? FolderIcon;
  return <Icon aria-hidden="true" data-slot="project-icon" className={cn("size-4 shrink-0", category?.[2] ?? projectColorClass(name), className)} />;
}
