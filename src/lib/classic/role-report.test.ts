// Role report: evaluates every starter's final forms (megas included) with everything unlocked and writes
// reports/role-<name>.json / .md. Runs only on demand:
//   ROLE_REPORT=baseline npx vitest run src/lib/classic/role-report.test.ts   (snapshot of a version)
//   ROLE_REPORT=compare  npx vitest run src/lib/classic/role-report.test.ts   (baseline vs current → role-compare.md)
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { Dex, type DexData } from "../dex";
import { buildTypeMatrix } from "../typeChart";
import { CandidateBuilder, ROLE_NAMES, ROLES, reasonText, type Candidate, type Role } from "./candidate";
import { resolveConfig } from "./config";
import { ROLE_THRESHOLD } from "./party";
import { fullyUnlocked } from "./fixtures";

const root = path.resolve(import.meta.dirname, "../../..");
const mode = process.env.ROLE_REPORT;

export interface Row {
  name: string;
  stat: "atk" | "spa";
  hybrid: boolean;
  primary: Role | null;
  roles: Role[];
  focus?: string;
  secondary?: Role[];
  note?: string;
}

export function summarize(c: Candidate, dex: Dex): Row {
  const u = (c as Candidate & { usage?: Candidate["usage"] }).usage;
  const why = u?.category.reasons.map((r) => reasonText(r, (f) => dex.name(f))) ?? [];
  return {
    name: c.form.name,
    stat: c.offenseStat,
    hybrid: c.hybrid,
    primary: c.primaryRole,
    roles: ROLES.filter((r) => c.roles[r].score >= ROLE_THRESHOLD),
    focus: u?.build.focus,
    secondary: u?.secondaryRoles.length ? u.secondaryRoles : undefined,
    note: [u?.category.note, ...why].filter(Boolean).join(" · ") || undefined,
  };
}

export function buildRows(): Row[] {
  const dex = new Dex(JSON.parse(fs.readFileSync(path.join(root, "public/data/dex.json"), "utf8")) as DexData);
  const b = new CandidateBuilder(dex, resolveConfig(dex), buildTypeMatrix(dex));
  const rows = new Map<string, Row>();
  for (const s of dex.species.filter((x) => x.starter && x.form === 0)) {
    const owned = fullyUnlocked(dex, s);
    for (const f of b.pickableForms(owned)) {
      if (!rows.has(f.name)) rows.set(f.name, summarize(b.build(owned, f), dex));
    }
  }
  return [...rows.values()];
}

const cat = (r: Row) => (r.hybrid ? "겸용" : r.stat === "atk" ? "물리" : "특수");
const roleList = (rs: Role[] | undefined) => (rs?.length ? rs.map((r) => ROLE_NAMES[r]).join("·") : "-");

describe.skipIf(!mode)("role report", () => {
  it("writes the report", () => {
    const rows = buildRows();
    if (mode !== "compare") {
      fs.writeFileSync(path.join(root, `reports/role-${mode}.json`), JSON.stringify(rows, null, 1));
      const counts = { 물리: 0, 특수: 0, 겸용: 0 };
      rows.forEach((r) => counts[cat(r)]++);
      const out = [
        `# 역할 판정 결과 (${mode})`,
        "",
        "모든 스타터의 최종 형태(메가 포함)를 전부 해금한 상태로 평가했다. `ROLE_REPORT=" + mode + "`로 생성.",
        "",
        `- 형태 ${rows.length}개 · 물리 ${counts.물리} · 특수 ${counts.특수} · 겸용 ${counts.겸용}`,
        "",
        "| 형태 | 분류 | 주 역할 | 역할(0.5 이상) | 빌드 | 보조 |",
        "|---|---|---|---|---|---|",
        ...rows.map(
          (r) =>
            `| ${r.name} | ${cat(r)} | ${r.primary ? ROLE_NAMES[r.primary] : "-"} | ${roleList(r.roles)} | ${r.focus ?? "-"} | ${roleList(r.secondary)} |`,
        ),
      ];
      fs.writeFileSync(path.join(root, `reports/role-${mode}.md`), out.join("\n") + "\n");
      return;
    }
    const base = new Map<string, Row>(
      (JSON.parse(fs.readFileSync(path.join(root, "reports/role-baseline.json"), "utf8")) as Row[]).map((r) => [r.name, r]),
    );
    const changedCat: string[] = [];
    const changedSpread: string[] = [];
    const tankSupport: string[] = [];
    const focus: Record<string, number> = {};
    for (const r of rows) {
      const o = base.get(r.name);
      focus[r.focus ?? "-"] = (focus[r.focus ?? "-"] ?? 0) + 1;
      if (r.secondary?.length) tankSupport.push(`| ${r.name} | ${roleList([r.primary!].filter(Boolean))} + ${roleList(r.secondary)} |`);
      if (!o) continue;
      if (cat(o) !== cat(r)) changedCat.push(`| ${r.name} | ${cat(o)} | ${cat(r)} | ${r.note ?? ""} |`);
      const had = o.roles.includes("spread");
      const has = r.roles.includes("spread");
      if (had !== has) changedSpread.push(`| ${r.name} | ${had ? "있음" : "없음"} | ${has ? "있음" : "없음"} |`);
    }
    const out = [
      "# 역할 판정 비교 (기존 → 새 로직)",
      "",
      "`reports/role-baseline.json`(기존 로직)과 지금 코드를 비교했다. `ROLE_REPORT=compare`로 생성.",
      "",
      `## 분류가 바뀐 형태 (${changedCat.length})`,
      "",
      "| 형태 | 기존 | 새 로직 | 근거 |",
      "|---|---|---|---|",
      ...changedCat,
      "",
      `## 광역기 역할이 생기거나 사라진 형태 (${changedSpread.length})`,
      "",
      "| 형태 | 기존 | 새 로직 |",
      "|---|---|---|",
      ...changedSpread,
      "",
      "## 빌드 방향 분포",
      "",
      ...Object.entries(focus).map(([k, v]) => `- ${k}: ${v}`),
      "",
      `## 보조 포지션(막이 + 서포터)을 받은 형태 (${tankSupport.length})`,
      "",
      "| 형태 | 포지션 |",
      "|---|---|",
      ...tankSupport,
    ];
    fs.writeFileSync(path.join(root, "reports/role-compare.md"), out.join("\n") + "\n");
  });
});
