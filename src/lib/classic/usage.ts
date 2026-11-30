// "How is this Pokemon usually played": real move strength (special calculations, charging, ability boosts,
// move source) and the physical / special / hybrid decision built from evidence. See prompts/role-logic-redesign.md.
import { TAG, type Dex, type DexSpecies, type MoveInfo } from "../dex";
import type { AbilityBoost, ResolvedConfig } from "./config";

/** Where a move comes from: egg moves are the strongest evidence of intended use, TMs the weakest */
export type MoveSource = "egg" | "level" | "tm";

export interface PoolMove {
  fid: number;
  m: MoveInfo;
  source: MoveSource;
}

export interface Reason {
  text: string;
  refs?: number[];
}

/** Effect numbers: user's attack, defense, sp. attack, sp. defense, speed; all stats; 0-6 are user stats */
export const SELF_ATK = 0;
export const SELF_DEF = 1;
export const SELF_SPA = 2;
export const SELF_SPD = 3;
export const SELF_SPE = 4;
export const SELF_ALL = 22;
export const SELF_STAT_MAX = 6;
export const OHKO_TAG = 68;
const RECOIL_TAGS = [10, 13] as const;
/** Fighting … Dark: hidden power types in IV order (HiddenPowerTypeAttr) */
const HIDDEN_POWER_TYPES = ["격투", "비행", "독", "땅", "바위", "벌레", "고스트", "강철", "불꽃", "물", "풀", "전기", "에스퍼", "얼음", "드래곤", "악"];

export const isRecoil = (m: MoveInfo) => m.tags.some((t) => t >= RECOIL_TAGS[0] && t <= RECOIL_TAGS[1]);
const sure = (c: number) => c === -1 || c >= 100;

/** What one Pokemon (form + active abilities) brings to every move evaluation */
export interface MoveCtx {
  dex: Dex;
  cfg: ResolvedConfig;
  form: DexSpecies;
  /** Selected ability + unlocked passive */
  abilities: number[];
  /** Save IVs (hidden power type); undefined in the species detail */
  ivs?: number[];
}

/** One attacking move as it really works for this Pokemon */
export interface EffMove {
  fid: number;
  m: MoveInfo;
  cat: 0 | 1;
  type: number;
  power: number;
  /** STAB multiplier (1 when not STAB) */
  stab: number;
  /** Ability, charging and other multipliers */
  mult: number;
  /** Shell Side Arm: counts for neither category as evidence */
  neutral: boolean;
  /** Body Press (user defense) / Foul Play (target attack): not evidence of the user's attack stat */
  statKind?: "def" | "target";
  /** Ability boost names that applied (for reasons) */
  boostedBy: number[];
}

/** Effective weight in kg: form weight × Heavy Metal / Light Metal, at least 0.1 (Pokemon.getWeight) */
export function weightOf(ctx: Pick<MoveCtx, "cfg" | "form" | "abilities">): number {
  let w = ctx.form.weight ?? 0;
  for (const a of ctx.abilities) w *= ctx.cfg.weightMultiplier.get(a) ?? 1;
  return Math.max(0.1, w);
}

/** Heavy Slam / Heat Crash power from target weight / user weight (CompareWeightPowerAttr) */
export function weightComparePower(userKg: number, targetKg: number): number {
  const rel = (targetKg / userKg) * 100;
  return rel < 20.01 ? 120 : rel < 25.01 ? 100 : rel < 33.35 ? 80 : rel < 50.01 ? 60 : 40;
}

/** Low Kick / Grass Knot power from the target's weight (WeightPowerAttr) */
export function targetWeightPower(targetKg: number): number {
  const steps = [10, 25, 50, 100, 200];
  let w = 0;
  while (w < steps.length && targetKg >= steps[w]) w++;
  return (w + 1) * 20;
}

/** Hidden Power type from the six IVs (HiddenPowerTypeAttr) */
export function hiddenPowerType(dex: Dex, ivs: number[]): number {
  const [hp, atk, def, spa, spd, spe] = ivs;
  const v = Math.floor((((hp & 1) + (atk & 1) * 2 + (def & 1) * 4 + (spe & 1) * 8 + (spa & 1) * 16 + (spd & 1) * 32) * 15) / 63);
  return dex.fid("type", HIDDEN_POWER_TYPES[v]);
}

/** Weathers this Pokemon sets itself (its own ability or passive) */
function ownWeather(ctx: MoveCtx): Set<"sun" | "rain" | "sand"> {
  const tags = new Set(ctx.abilities.flatMap((a) => ctx.dex.abilityTags(a)));
  const out = new Set<"sun" | "rain" | "sand">();
  if (tags.has(TAG.SUN_SETTER)) out.add("sun");
  if (tags.has(TAG.RAIN_SETTER)) out.add("rain");
  if (tags.has(TAG.SAND_SETTER)) out.add("sand");
  return out;
}

/** Boost multiplier after discounting its condition (status, low HP, weather, ally) */
function boostMult(ctx: MoveCtx, b: AbilityBoost, mult = b.mult): number {
  const d = ctx.cfg.raw.conditionDiscount;
  if (!b.condition) return mult;
  const factor =
    b.condition === "sun" || b.condition === "sand"
      ? ownWeather(ctx).has(b.condition) ? d.selfWeather : d.otherWeather
      : d[b.condition];
  return 1 + (mult - 1) * factor;
}

/** Attacking-stat multiplier from abilities (Huge Power, Hustle, Solar Power...) */
export function statMult(ctx: MoveCtx, stat: "atk" | "spa"): { mult: number; by: number[] } {
  let mult = 1;
  const by: number[] = [];
  for (const a of ctx.abilities) {
    const b = ctx.cfg.abilityBoosts.get(a);
    if (b?.stat !== stat) continue;
    const m = boostMult(ctx, b);
    if (m > 1) {
      mult *= m;
      by.push(a);
    }
  }
  return { mult, by };
}

/** Charging moves whose charge turn this Pokemon's own weather removes */
export function chargeSkipped(ctx: MoveCtx): Set<number> {
  const out = new Set<number>();
  for (const a of ctx.abilities) ctx.cfg.chargeSkip.get(a)?.forEach((f) => out.add(f));
  return out;
}

/**
 * A move as it really works for this Pokemon, or null when it is not a usable attack (status, OHKO, fixed damage,
 * excluded variable moves). `hasSetup`: the Pokemon has a stat-boosting move (Stored Power).
 */
export function effectiveMove(ctx: MoveCtx, fid: number, m: MoveInfo, hasSetup = false): EffMove | null {
  const { cfg, form, dex } = ctx;
  if (m.cat === 2 || m.tags.includes(OHKO_TAG)) return null;
  const vc = cfg.raw.variableCalc;
  const [, atk, , spa, , spe] = form.stats;
  let cat: 0 | 1 = m.cat;
  let type = m.type;
  let power = m.power;
  let mult = 1;
  let neutral = false;
  let statKind: EffMove["statKind"];
  switch (cfg.variableCalc.get(fid)) {
    case "exclude":
      return null;
    case "higherAttackStat":
      cat = atk > spa ? 0 : 1;
      break;
    case "neutral":
      neutral = true;
      break;
    case "userDefense":
      statKind = "def";
      break;
    case "targetAttack":
      statKind = "target";
      break;
    case "hpScaled":
      mult *= spe >= vc.fastSpeed ? vc.fastHpScaled : vc.hpScaled;
      break;
    case "statStages":
      power = hasSetup ? vc.statStagesPower : vc.statStagesNoSetupPower;
      break;
    case "weightCompare":
      power = weightComparePower(weightOf(ctx), cfg.raw.weight.referenceTargetKg);
      break;
    case "targetWeight":
      power = targetWeightPower(cfg.raw.weight.referenceTargetKg);
      mult *= vc.targetWeight;
      break;
    case "slowerStronger":
      power = Math.min(150, Math.floor((25 * vc.referenceSpeed) / Math.max(1, spe)) + 1);
      break;
    case "fasterStronger": {
      const r = spe / vc.referenceSpeed;
      power = r >= 4 ? 150 : r >= 3 ? 120 : r >= 2 ? 80 : r >= 1 ? 60 : 40;
      break;
    }
    case "typeLoss":
      mult *= vc.typeLoss;
      break;
    case "targetHpScaled":
      // Crush Grip / Wring Out / Hard Press: max power × target HP ratio; foes start each wave at full HP
      power = (vc.targetHpMaxPower as Record<string, number>)[dex.name(fid)] ?? 0;
      mult *= vc.targetHpScaled;
      break;
    case "lowHpStronger":
      // Flail / Reversal: strong only at low HP, which the player has to set up on purpose
      power = vc.lowHpPower;
      break;
    case "friendship":
      // Return, Pika Papow, Veevee Volley: friendship / 2.5. Starters reach max friendship only ~65 waves in
      power = vc.friendshipPower;
      mult *= vc.friendship;
      break;
    case "fixedLevel":
      // Seismic Toss / Night Shade: damage = level, not an attack-stat move (tank / support filler only)
      return null;
    case "userType":
      type = form.types[0];
      break;
    case "hiddenPower":
      if (!ctx.ivs) return null;
      type = hiddenPowerType(dex, ctx.ivs);
      break;
  }
  const sig = cfg.speciesType.get(fid);
  if (sig && form.name.includes(sig.species)) type = sig.type === "last" ? form.types[form.types.length - 1] : sig.type;
  if (power <= 0) return null;

  // Two-turn moves: discounted unless this Pokemon's own weather removes the charge turn
  if (m.tags.includes(TAG.CHARGING) && !chargeSkipped(ctx).has(fid)) {
    const c = cfg.raw.charge;
    mult *= cfg.chargeStatUp.has(fid) ? c.statUp : cfg.chargeHiding.has(fid) ? c.hiding : c.plain;
  }

  // Ability boosts: only moves that meet the ability's condition (tag, type, category, skins)
  const boostedBy: number[] = [];
  let stabMult = 1.5;
  for (const a of ctx.abilities) {
    const b = cfg.abilityBoosts.get(a);
    if (!b || b.stat) continue;
    if (b.stab) {
      stabMult = b.stab;
      continue;
    }
    if (b.toType != null) {
      const tagOk = b.tag == null || m.tags.includes(b.tag);
      const fromOk = b.fromType == null || b.fromType === -1 || b.fromType === type;
      if (tagOk && fromOk && !sig) {
        type = b.toType;
        mult *= boostMult(ctx, b);
        boostedBy.push(a);
      }
      continue;
    }
    const hit =
      (b.tag != null && m.tags.includes(b.tag)) ||
      (b.types != null && b.types.has(type)) ||
      (b.cat != null && b.cat === cat);
    if (hit) {
      const bm = boostMult(ctx, b);
      if (bm > 1) {
        mult *= bm;
        boostedBy.push(a);
      }
    }
  }
  if (isRecoil(m) && !ctx.abilities.some((a) => cfg.recoilImmuneAbilities.has(a))) mult *= 0.9;
  const stab = form.types.includes(type) ? stabMult : 1;
  return { fid, m, cat, type, power, stab, mult, neutral, statKind, boostedBy };
}

/** Move score: power × accuracy × STAB × multipliers × source weight */
export function moveScore(e: EffMove, source: MoveSource, cfg: ResolvedConfig): number {
  return e.power * (e.m.acc > 0 ? e.m.acc / 100 : 1) * e.stab * e.mult * cfg.raw.category.sourceWeight[source];
}

/**
 * Stat-boosting setup moves for one stat effect (SELF_ATK / SELF_SPA): +2, all stats, or +1 with another
 * stat of the user. Non-Ghost Curse counts as attack (and defense) setup; Rototiller / Flower Shield only for
 * Grass types.
 */
export function setupMoves(ctx: MoveCtx, pool: PoolMove[], eff: number, catNo: 0 | 1): PoolMove[] {
  return pool.filter((p) => {
    const procs = procsFor(ctx, p.fid, p.m);
    if (!(p.m.cat === 2 || (p.m.power > 0 && p.m.cat === catNo))) return false;
    const ups = procs.filter(([c, e, s]) => sure(c) && s > 0 && e <= SELF_STAT_MAX);
    return (
      procs.some(([c, e, s]) => sure(c) && s > 0 && e === SELF_ALL) ||
      ups.some(([, e, s]) => e === eff && s >= 2) ||
      (ups.some(([, e]) => e === eff) && ups.length >= 2) ||
      (p.m.cat !== 2 && ups.some(([, e]) => e === eff))
    );
  });
}

/** Self stat changes of a move, with the type-dependent moves resolved (Curse, Rototiller, Flower Shield) */
export function procsFor(ctx: Pick<MoveCtx, "cfg" | "form">, fid: number, m: MoveInfo): MoveInfo["procs"] {
  const { cfg, form } = ctx;
  if (fid === cfg.curse.move) {
    return form.types.includes(cfg.curse.type) ? [] : [[-1, SELF_ATK, 1], [-1, SELF_DEF, 1], [-1, SELF_SPE, -1]];
  }
  const need = cfg.setupIfType.get(fid);
  if (need != null) {
    if (!form.types.includes(need)) return [];
    // Rototiller raises attack and sp. attack, Flower Shield defense, of Grass-type Pokemon
    return m.procs.length >= 2 ? [[-1, SELF_ATK, 1], [-1, SELF_SPA, 1]] : [[-1, SELF_DEF, 1]];
  }
  return m.procs;
}

/** Support (disruption) moves of this Pokemon: the config list, Ghost-type Curse, Poison-type Toxic */
export function isSupportMove(ctx: Pick<MoveCtx, "cfg" | "form">, fid: number): boolean {
  const { cfg, form } = ctx;
  if (cfg.supportMoves.has(fid)) return true;
  if (fid === cfg.curse.move) return form.types.includes(cfg.curse.type);
  const t = cfg.supportIfType.get(fid);
  return t != null && form.types.includes(t);
}

/** Evidence for one attack category */
export interface SideEvidence {
  /** Expected strength: stat × stat ability × (2 × best STAB + coverage × top 2 others) × (1 + setup) */
  value: number;
  /** Distinct moves scoring at least decentMoveRatio of this side's best */
  decent: number;
  setup: PoolMove | null;
  /** Every setup move for this side */
  setups: PoolMove[];
  /** An ability boosts this side (move boost or stat multiplier) */
  synergy: number[];
  /** Best moves (for reasons) */
  top: number[];
}

export function sideEvidence(ctx: MoveCtx, pool: PoolMove[], cat: 0 | 1): SideEvidence {
  const { cfg, form } = ctx;
  const c = cfg.raw.category;
  const stat = cat === 0 ? "atk" : "spa";
  const setups = setupMoves(ctx, pool, cat === 0 ? SELF_ATK : SELF_SPA, cat);
  const setup = setups.sort((a, b) => c.sourceWeight[b.source] - c.sourceWeight[a.source])[0] ?? null;
  const scored: { fid: number; type: number; v: number; stab: boolean; boostedBy: number[] }[] = [];
  for (const p of pool) {
    const e = effectiveMove(ctx, p.fid, p.m, !!setup);
    if (!e || e.cat !== cat || e.neutral || e.statKind) continue;
    scored.push({ fid: p.fid, type: e.type, v: moveScore(e, p.source, cfg), stab: e.stab > 1, boostedBy: e.boostedBy });
  }
  const bestByType = new Map<number, (typeof scored)[number]>();
  for (const s of scored) if (s.v > (bestByType.get(s.type)?.v ?? 0)) bestByType.set(s.type, s);
  const all = [...bestByType.values()].sort((a, b) => b.v - a.v);
  const stab = all.find((s) => s.stab);
  const rest = all.filter((s) => s !== stab);
  const sm = statMult(ctx, stat);
  const base = (stab?.v ?? 0) * 2 + c.coverageWeight * ((rest[0]?.v ?? 0) + (rest[1]?.v ?? 0));
  const value = form.stats[cat === 0 ? 1 : 3] * sm.mult * base * (1 + (setup ? c.setupBonus * c.sourceWeight[setup.source] : 0));
  const max = Math.max(0, ...scored.map((s) => s.v));
  const decent = new Set(scored.filter((s) => s.v >= max * c.decentMoveRatio && s.v > 0).map((s) => s.fid)).size;
  const synergy = [...new Set([...sm.by, ...scored.filter((s) => s.v >= max * c.decentMoveRatio).flatMap((s) => s.boostedBy)])];
  return { value, decent, setup, setups, synergy, top: [stab, ...rest].filter((s): s is NonNullable<typeof s> => !!s).slice(0, 2).map((s) => s.fid) };
}

export interface HybridRule {
  minOffense: number;
  closeRatio: number;
  highMin: number;
  highRatio: number;
}

/**
 * Whether attack and sp. attack are close enough to use either category (stats: [HP, Atk, Def, SpA, SpD, Spe]).
 * Low-offense Pokemon (higher stat below minOffense) are never hybrid.
 */
export function isHybridStats(stats: readonly number[], rule: HybridRule): boolean {
  const lo = Math.min(stats[1], stats[3]);
  const hi = Math.max(stats[1], stats[3]);
  if (hi < rule.minOffense) return false;
  return lo >= hi * rule.closeRatio || (lo >= rule.highMin && lo >= hi * rule.highRatio);
}

export interface CategoryResult {
  stat: "atk" | "spa";
  hybrid: boolean;
  /** Fixed by the user's forceCategory list */
  forced: boolean;
  scores: { atk: number; spa: number };
  /** Usable moves of each category (see sideEvidence) */
  decent: { atk: number; spa: number };
  reasons: Reason[];
  /** One-line note when the main category is not simply the higher stat */
  note: string | null;
}

const catName = (k: "atk" | "spa") => (k === "atk" ? "물리" : "특수");
const other = (k: "atk" | "spa"): "atk" | "spa" => (k === "atk" ? "spa" : "atk");

/**
 * Physical / special / hybrid of one form from accumulated evidence. One move never flips the category or makes
 * a hybrid: the lower side needs minLowMoves usable moves, and a hybrid also needs minHybridEvidence independent
 * pieces (close stats, several usable moves, setup, ability synergy).
 */
export function decideCategory(ctx: MoveCtx, pool: PoolMove[]): CategoryResult {
  const { cfg, form } = ctx;
  const c = cfg.raw.category;
  const [, atk, , spa] = form.stats;
  const ev = { atk: sideEvidence(ctx, pool, 0), spa: sideEvidence(ctx, pool, 1) };
  const scores = { atk: ev.atk.value, spa: ev.spa.value };
  const decent = { atk: ev.atk.decent, spa: ev.spa.decent };
  const reasons: Reason[] = [];
  const forced = cfg.forceCategory.get(form.name);
  if (forced) {
    return { stat: forced, hybrid: false, forced: true, scores, decent, reasons: [{ text: `${catName(forced)}형 고정 (설정)` }], note: null };
  }
  let note: string | null = null;
  let main: "atk" | "spa";
  if (atk === spa) {
    main = scores.atk >= scores.spa ? "atk" : "spa";
    note = `공격·특공이 같아 기술 구성이 더 강한 ${catName(main)}형으로 평가`;
  } else {
    const high: "atk" | "spa" = atk > spa ? "atk" : "spa";
    const low = other(high);
    // An ability that powers the lower side (Huge Power, Iron Fist...) only needs it to come out ahead on the same
    // scale; otherwise the lower side must be flipRatio times stronger
    const need = ev[low].synergy.length ? 1 : cfg.raw.hybrid.flipRatio;
    const flip = scores[low] >= scores[high] * need && ev[low].decent >= c.minLowMoves;
    main = flip ? low : high;
    if (flip) {
      note = `${catName(high)} 능력치가 높지만 ${catName(low)} 기술 구성이 ${(scores[low] / scores[high]).toFixed(1)}배 강해 ${catName(low)}형으로 평가`;
    }
  }
  reasons.push({ text: `${catName(main)} 주력기`, refs: ev[main].top });
  const setup = ev[main].setup;
  if (setup) reasons.push({ text: "랭크업", refs: [setup.fid] });
  if (ev[main].synergy.length) reasons.push({ text: "특성 시너지", refs: ev[main].synergy });

  const low = other(main);
  // A setup move raising both attack stats (Growth, Work Up) is not evidence for one side
  const mainEff = main === "atk" ? SELF_ATK : SELF_SPA;
  // TM-only setup moves are too common to count (almost every Pokemon gets Swords Dance by TM)
  const lowOnlySetup = ev[low].setups.some(
    (p) => p.source !== "tm" && !procsFor(ctx, p.fid, p.m).some(([, e, s]) => s > 0 && (e === mainEff || e === SELF_ALL)),
  );
  const evidence = [
    isHybridStats(form.stats, cfg.raw.hybrid) ? "능력치 근접" : "",
    ev[low].decent >= c.minLowMoves ? `쓸 만한 ${catName(low)}기 ${ev[low].decent}개` : "",
    lowOnlySetup ? `${catName(low)} 랭크업` : "",
    ev[low].synergy.length ? `${catName(low)} 특성 시너지` : "",
  ].filter(Boolean);
  const hybrid =
    scores[low] >= scores[main] * c.hybridRatio && ev[low].decent >= c.minLowMoves && evidence.length >= c.minHybridEvidence;
  if (hybrid) reasons.push({ text: `겸용: ${evidence.join(", ")}` });
  return { stat: main, hybrid, forced: false, scores, decent, reasons, note };
}
