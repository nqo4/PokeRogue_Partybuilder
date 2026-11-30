// Usage judgment checks from prompts/role-logic-redesign.md (section 8), on the real dex with everything unlocked.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Dex, type DexData } from "../dex";
import { buildTypeMatrix } from "../typeChart";
import { CandidateBuilder, ROLE_THRESHOLD, type Candidate } from "./candidate";
import { resolveConfig } from "./config";
import { fullyUnlocked } from "./fixtures";
import { effectiveMove, hiddenPowerType, isSupportMove, type MoveCtx } from "./usage";

const root = path.resolve(import.meta.dirname, "../../..");
const dex = new Dex(JSON.parse(fs.readFileSync(path.join(root, "public/data/dex.json"), "utf8")) as DexData);
const cfg = resolveConfig(dex);
const builder = new CandidateBuilder(dex, cfg, buildTypeMatrix(dex));

const form = (name: string) => {
  const f = dex.species.find((s) => s.name === name);
  if (!f) throw new Error(`no ${name}`);
  return f;
};
const cache = new Map<string, Candidate>();
const cand = (name: string): Candidate => {
  if (!cache.has(name)) {
    const f = form(name);
    const starter = dex.family(f.family).find((s) => s.starter && s.form === 0) ?? f;
    cache.set(name, builder.build(fullyUnlocked(dex, starter), f));
  }
  return cache.get(name)!;
};
const kind = (name: string) => (cand(name).hybrid ? "hybrid" : cand(name).offenseStat);
const mv = (n: string) => dex.fid("move", n);
const ab = (n: string) => dex.fid("ability", n);
const ctxOf = (name: string, abilities: string[]): MoveCtx => ({ dex, cfg, form: form(name), abilities: abilities.map(ab) });
const eff = (name: string, abilities: string[], move: string) => effectiveMove(ctxOf(name, abilities), mv(move), dex.move(mv(move))!);

describe("physical / special / hybrid by usage", () => {
  it.each([
    ["보스로라", "atk"], // TM Meteor Beam / Steel Beam do not make it special
    ["피죤투", "spa"], // egg moves Boomburst, Hurricane, Calm Mind; charging Sky Attack is discounted
    ["심보러", "spa"],
    ["기가이어스", "atk"], // TM Meteor Beam
    ["메가리자몽Y", "spa"],
    ["체리꼬 (네거폼)", "spa"],
    ["강챙이", "atk"],
    ["거북왕", "spa"], // 83/85 even with Wave Crash
    ["뮤", "spa"],
    ["지라치", "spa"],
    ["솔가레오", "atk"], // Photon Geyser is a physical STAB move for it
    ["마릴리", "atk"],
    ["제라오라", "atk"], // passive Iron Fist + punches
    ["폭음룡", "spa"], // passive Punk Rock + sound moves
    ["무쇠감투", "spa"], // Sharpness powers both sides; the stat gap keeps it special
    ["칼라마네로", "atk"], // one special move (Psycho Boost) never flips it
    ["덩쿠림보", "spa"], // Growth raises both sides: not evidence for physical
    ["윈디", "atk"], // no particular reason to play it special
    ["대검귀", "atk"], // Swords Dance: played physical (forceCategory)
    ["메가아쿠스타", "atk"], // Huge Power (forceCategory: only Aqua Break left as a usable physical move)
    ["얼음귀신", "spa"], // egg Nasty Plot, mostly special moves; Explosion does not count
    ["메가얼음귀신", "spa"],
    ["메가한카리아스Z", "spa"], // one of the few Garchomp forms played special (forceCategory)
  ])("%s → %s", (name, want) => {
    expect(kind(name)).toBe(want);
  });

  it.each(["망나뇽", "루카리오", "한카리아스", "라이츄", "메가망나뇽"])("%s → hybrid", (name) => {
    expect(kind(name)).toBe("hybrid");
  });
});

describe("special calculations", () => {
  it("HP / friendship moves get a discounted power; fixed level damage is not an attack", () => {
    const grip = eff("레지기가스", [], "묵사발")!;
    expect(grip.power).toBe(120);
    expect(grip.mult).toBeCloseTo(0.75);
    expect(eff("대왕끼리동", [], "하드프레스")!.power).toBe(100);
    expect(eff("루카리오", [], "기사회생")!.power).toBe(40);
    const flail = eff("잉어킹", [], "바둥바둥")!;
    expect(flail.power).toBe(40);
    const ret = eff("망나뇽", [], "은혜갚기")!;
    expect(ret.power).toBe(102);
    expect(ret.mult).toBeCloseTo(0.75);
    expect(eff("망나뇽", [], "화풀이")).toBeNull();
    expect(eff("해피너스", [], "지구던지기")).toBeNull();
  });

  it("Photon Geyser is physical when attack is higher", () => {
    const e = eff("솔가레오", [], "포톤가이저")!;
    expect(e.cat).toBe(0);
    expect(e.stab).toBe(1.5);
    expect(eff("뮤", [], "포톤가이저")!.cat).toBe(1);
  });

  it("Shell Side Arm hits with the higher attack stat; Explosion / Self-Destruct are not evaluated", () => {
    expect(eff("메가한카리아스", [], "셸암즈")!.cat).toBe(0); // 170 / 120
    expect(eff("대검귀", [], "셸암즈")!.cat).toBe(1); // 100 / 108
    expect(eff("메가얼음귀신", [], "대폭발")).toBeNull();
    expect(eff("메가얼음귀신", [], "자폭")).toBeNull();
  });

  it("Body Press is not physical evidence, but a defensive build's attack", () => {
    expect(eff("보스로라", [], "바디프레스")!.statKind).toBe("def");
    expect(cand("보스로라").usage.category.reasons.some((r) => r.refs?.includes(mv("바디프레스")))).toBe(false);
    expect(cand("보스로라").usage.build.focus).toBe("defense");
    expect(cand("보스로라").builds.physTank.moveset.map((m) => m.fid)).toContain(mv("바디프레스"));
  });

  it("charging moves are discounted unless the user's own weather skips the charge", () => {
    expect(eff("메가리자몽Y", ["터보블레이즈"], "솔라빔")!.mult).toBe(cfg.raw.charge.plain);
    expect(eff("메가리자몽Y", ["가뭄"], "솔라빔")!.mult).toBe(1);
    expect(eff("체리꼬 (네거폼)", ["플라워기프트", "가뭄"], "솔라빔")!.stab).toBe(1.5);
    expect(eff("피죤투", [], "불새")!.mult).toBeLessThan(1);
  });

  it("skins change the type and STAB (Mega Dragonite Aerilate Hyper Voice is a STAB spread move)", () => {
    const e = eff("메가망나뇽", ["스카이스킨"], "하이퍼보이스")!;
    expect(e.type).toBe(dex.fid("type", "비행"));
    expect(e.stab).toBe(1.5);
    expect(cand("메가망나뇽").roles.spread.score).toBeGreaterThanOrEqual(ROLE_THRESHOLD);
  });

  it("only the main category's spread moves count; Synchronoise never does", () => {
    expect(cand("강챙이").roles.spread.score).toBeLessThan(ROLE_THRESHOLD); // Surf / Muddy Water are special
    for (const n of ["슬리퍼", "심보러"]) {
      const refs = cand(n).roles.spread.reasons.flatMap((r) => r.refs ?? []);
      expect(refs, n).not.toContain(mv("싱크로노이즈"));
    }
  });

  it("weight: Heavy Metal powers Heavy Slam, Light Metal weakens it", () => {
    expect(form("보스로라").weight).toBe(360);
    const heavy = eff("보스로라", ["헤비메탈"], "헤비봄버")!;
    expect(heavy.power).toBe(120);
    expect(heavy.stab).toBe(1.5);
    const light = eff("레지스틸", ["라이트메탈"], "헤비봄버")!.power;
    expect(light).toBeLessThan(eff("레지스틸", ["클리어바디"], "헤비봄버")!.power);
  });

  it("Body Purge is never recommended with Heavy Slam / Heat Crash", () => {
    const weight = new Set([mv("헤비봄버"), mv("히트스탬프")]);
    for (const s of dex.species.filter((x) => x.starter && x.form === 0)) {
      const owned = fullyUnlocked(dex, s);
      for (const f of builder.pickableForms(owned)) {
        const c = builder.build(owned, f);
        for (const b of [c.moveset, ...Object.values(c.builds).map((x) => x.moveset)]) {
          const fids = b.map((m) => m.fid);
          expect(fids.includes(mv("바디퍼지")) && fids.some((x) => weight.has(x)), f.name).toBe(false);
        }
      }
    }
  });

  it("Hidden Power type follows the IVs", () => {
    expect(hiddenPowerType(dex, [31, 31, 31, 31, 31, 31])).toBe(dex.fid("type", "악"));
    expect(hiddenPowerType(dex, [30, 30, 30, 30, 30, 30])).toBe(dex.fid("type", "격투"));
  });
});

describe("type-dependent moves and build", () => {
  it("Curse is a support move only for Ghost types", () => {
    expect(isSupportMove(ctxOf("팬텀", []), mv("저주"))).toBe(true);
    expect(isSupportMove(ctxOf("야도란", []), mv("저주"))).toBe(false);
  });

  it("non-Ghost Curse is attack and defense setup (Slowbro: physical tank setup, not disruption)", () => {
    const slowbro = cand("야도란");
    expect(slowbro.usage.build.focus).toBe("defense");
    expect(slowbro.roles.physTank.reasons.some((r) => r.refs?.includes(mv("저주")))).toBe(true);
    expect(slowbro.roles.support.reasons.some((r) => r.refs?.includes(mv("저주")))).toBe(false);
  });

  it("a defensive tank with 3+ disruption moves also supports (Articuno); fewer stays a tank", () => {
    const articuno = cand("프리져");
    expect(articuno.usage.build.focus).toBe("defense");
    expect(["physTank", "specTank"]).toContain(articuno.primaryRole);
    expect(articuno.usage.secondaryRoles).toEqual(["support"]);
    for (const n of ["블래키", "해피너스", "야도란"]) {
      expect(cand(n).usage.build.focus, n).toBe("defense");
      expect(cand(n).usage.secondaryRoles, n).toEqual([]);
    }
  });
});

describe("movesets", () => {
  it("Lucario: all 4 egg moves start (Triple Axel counts its 3 hits); same-type alternatives, TMs only as alternatives", () => {
    const f = form("루카리오");
    const owned = fullyUnlocked(dex, dex.family(f.family).find((s) => s.starter && s.form === 0)!);
    const eggs = owned.eggMoves.map((e) => e.fid);
    expect(eggs).toContain(mv("트리플악셀"));
    const phys = builder.build(owned, f, "atk");
    expect(phys.moveset.map((p) => p.fid).sort()).toEqual([...eggs].sort());
    const spec = builder.build(owned, f, "spa");
    const steel = spec.finalMoveset.find((p) => p.fid === mv("타키온커터"))!;
    expect(steel.alts).toContain(mv("철제광선"));
    for (const a of steel.alts!) expect(dex.move(a)!.type).toBe(dex.move(mv("타키온커터"))!.type);
  });

  it("start moves fill 4 slots when 4+ start moves exist; alternatives never repeat a move", () => {
    for (const s of dex.species.filter((x) => x.starter && x.form === 0).slice(0, 150)) {
      const owned = fullyUnlocked(dex, s);
      const start = new Set(owned.eggMoves.map((e) => e.fid));
      for (const [k, code] of Object.entries(s.moves)) if (code >= 1 && code <= 5) start.add(Number(k));
      const c = builder.build(owned);
      for (const b of Object.values(c.builds)) {
        for (const list of [b.moveset, b.final]) {
          const all = list.flatMap((p) => [p.fid, ...(p.alts ?? [])]);
          expect(new Set(all).size, c.form.name).toBe(all.length);
        }
        const usable = [...start].filter((f) => !cfg.movesetExclude.has(f) && dex.move(f)?.power !== 0);
        if (usable.length >= 6) expect(b.moveset.length, c.form.name).toBe(4);
        // final moves are learnable: level-up / egg / TM, each with a source label
        for (const p of b.final) for (const f of [p.fid, ...(p.alts ?? [])]) expect(c.moveSource[f], `${c.form.name} ${dex.name(f)}`).toBeTruthy();
        // a TM is only an alternative (it may never show up in the shop); Focus Punch is never suggested
        for (const p of b.final) expect(c.moveSource[p.fid], `${c.form.name} ${dex.name(p.fid)}`).not.toBe("기술머신");
        for (const list of [b.moveset, b.final]) expect(list.flatMap((p) => [p.fid, ...(p.alts ?? [])])).not.toContain(mv("힘껏펀치"));
      }
    }
  });

  it("Mega Garchomp Z (special) gets 4 start moves with one setup move; the other setup is its alternative", () => {
    const c = cand("메가한카리아스Z");
    expect(c.moveset.length).toBe(4);
    const setups = c.moveset.filter((p) => p.why === "랭크업");
    expect(setups.length).toBe(1);
    expect(setups[0].fid).toBe(mv("나쁜음모"));
    expect(setups[0].alts).toContain(mv("용의춤"));
  });

  it("at most one setup move per moveset", () => {
    for (const s of dex.species.filter((x) => x.starter && x.form === 0).slice(0, 200)) {
      const c = builder.build(fullyUnlocked(dex, s));
      for (const b of Object.values(c.builds))
        for (const list of [b.moveset, b.final])
          expect(list.filter((p) => /랭크업/.test(p.why)).length, c.form.name).toBeLessThanOrEqual(1);
    }
  });
});

describe("player's category choice", () => {
  const build = (name: string, play: "atk" | "spa" | "hybrid") => {
    const f = form(name);
    const starter = dex.family(f.family).find((s) => s.starter && s.form === 0) ?? f;
    return builder.build(fullyUnlocked(dex, starter), f, play);
  };
  it("hybrid forms offer all three; picking one category drops the other", () => {
    expect(cand("망나뇽").playOptions).toEqual(expect.arrayContaining(["atk", "spa", "hybrid"]));
    const spa = build("망나뇽", "spa");
    expect([spa.play, spa.offenseStat, spa.hybrid]).toEqual(["spa", "spa", false]);
    expect(spa.usage.category.reasons[0].text).toBe("특수형 직접 선택");
  });
  it("natures follow the choice: a hybrid lowers a defense, not an attack stat", () => {
    const down = (c: Candidate) => c.nature?.why.split(" ")[1];
    expect(down(build("망나뇽", "spa"))).toBe("공격↓");
    expect(down(build("망나뇽", "atk"))).toBe("특공↓");
    expect(["방어↓", "특방↓"]).toContain(down(build("망나뇽", "hybrid")));
  });
  it("forced forms and choices outside the options keep the decision", () => {
    expect(cand("대검귀").playOptions).toEqual(["atk"]);
    expect(build("대검귀", "spa").offenseStat).toBe("atk");
  });
});
