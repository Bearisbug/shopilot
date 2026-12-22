import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import "@/components/ds/theme.css";
import pkg from "../../../../package.json";
import { GROUPS, NOTES } from "./notes";

// npm 包清单：名单直接读 package.json，装了新包重新部署就会出现；免登录页面，不写版本号
export const metadata: Metadata = {
  title: "npm 包 · 设计系统",
  robots: { index: false, follow: false },
};

type Row = { name: string; text: string; dev: boolean };

/** 还没写中文说明的包，先用它自带的英文简介 */
async function ownDescription(name: string): Promise<string> {
  try {
    return JSON.parse(await readFile(join(/* turbopackIgnore: true */ process.cwd(), "node_modules", name, "package.json"), "utf8")).description ?? "";
  } catch {
    return "";
  }
}

function PackageGroupSection({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section aria-label={title} className="grid gap-4 border-t py-6 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
      <h2 className="text-sm font-medium">
        {title} <span className="font-normal text-muted-foreground tabular-nums">{rows.length}</span>
      </h2>
      <ul className="flex flex-col gap-4">
        {rows.map((r) => (
          <li key={r.name} className="grid gap-x-6 gap-y-1 sm:grid-cols-[16rem_minmax(0,1fr)]">
            <span className="flex min-w-0 items-baseline gap-2">
              <a href={`https://www.npmjs.com/package/${r.name}`} target="_blank" rel="noreferrer" className="focus-ring min-w-0 rounded-sm text-sm font-medium break-words text-(--semantic-color-text-link)">
                {r.name}
              </a>
              {r.dev && <span className="t-micro shrink-0 text-muted-foreground">开发用</span>}
            </span>
            <span className="text-sm">{r.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function PackagesPage() {
  // 只含类型声明的 @types/* 跟着对应的包走，不单列
  const listed = (deps: Record<string, string>, dev: boolean) => Object.keys(deps).filter((n) => !n.startsWith("@types/")).map((name) => ({ name, dev }));
  const all = [...listed(pkg.dependencies, false), ...listed(pkg.devDependencies, true)];
  const fresh = await Promise.all(
    all.filter((p) => !Object.hasOwn(NOTES, p.name)).map(async (p) => ({ ...p, text: (await ownDescription(p.name)) || "还没写说明" })),
  );
  return (
    <main className="ds scroll-y scroll-page h-dvh">
      <header className="sticky top-0 z-10 border-b bg-background">
        <div className="mx-auto max-w-5xl px-4 pt-5 pb-3 sm:px-6">
          <Link href="/design-system" className="t-body focus-ring rounded-sm text-(--semantic-color-text-link)">
            设计系统
          </Link>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-6 gap-y-2">
            <h1 className="text-2xl font-semibold">npm 包</h1>
            <p className="t-body text-muted-foreground tabular-nums">
              共 {all.length} 个：线上用 {all.filter((p) => !p.dev).length} 个，开发和测试用 {all.filter((p) => p.dev).length} 个
            </p>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 pb-24 sm:px-6">
        <p className="max-w-prose py-8 text-sm text-muted-foreground">名单直接读项目的依赖文件，装了新包、发布之后就会出现在这里。</p>
        {fresh.length > 0 && <PackageGroupSection title="新加入" rows={fresh} />}
        {GROUPS.map((g) => {
          const rows = all.filter((p) => Object.hasOwn(NOTES, p.name) && NOTES[p.name][0] === g).map((p) => ({ ...p, text: NOTES[p.name][1] }));
          return rows.length > 0 && <PackageGroupSection key={g} title={g} rows={rows} />;
        })}
      </div>
    </main>
  );
}
