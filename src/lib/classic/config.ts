// 설정 파일(JSON)을 fid 기반으로 풀어 둔다. 이름이 Dex 에 없으면 바로 오류를 낸다.
import classicJson from "../../config/classic.json";
import abilityEffectsJson from "../../config/abilityEffects.json";
import type { Dex } from "../dex";

export type ClassicConfig = typeof classicJson;

export interface AbilityEffect {
  /** 공격 타입 fid → 받는 배율 */
  multiplier: Map<number, number>;
  superEffective?: number;
  onlySuperEffective?: boolean;
  notes: string[];
}

export interface ResolvedConfig {
  raw: ClassicConfig;
  excludePriority: Set<number>;
  recoveryMoves: Set<number>;
  /** 물리막이·특수막이로 보는 특성 */
  physTankAbilities: Set<number>;
  specTankAbilities: Set<number>;
  /** 회복기처럼 보는 특성 (재생력·포이즌힐 등) */
  healAbilities: Set<number>;
  supportMoves: Set<number>;
  supportAbilities: Set<number>;
  multiHitAbilities: Set<number>;
  excludeMultiMoves: Set<number>;
  /** 기술 4개 추천에서 뺄 기술 */
  movesetExclude: Set<number>;
  /** 반동기 감점을 하지 않는 특성 */
  recoilImmuneAbilities: Set<number>;
  /** 단점 특성 fid → 공격 역할 배율 */
  drawbackAbilities: Map<number, number>;
  offenseAbilities: Map<number, number>;
  synergyPairs: { abilities: [number, number]; bonus: number; label: string }[];
  abilityEffects: Map<number, AbilityEffect>;
  /** Pokemon always treated as physical/special hybrid regardless of stats (evaluated form names) */
  hybridSpecies: Set<string>;
  /** User-fixed category per evaluated form name */
  forceCategory: Map<string, "atk" | "spa">;
  chargeStatUp: Set<number>;
  chargeHiding: Set<number>;
  /** Ability → charging moves whose charge turn it removes (its own weather) */
  chargeSkip: Map<number, Set<number>>;
  variableCalc: Map<number, VariableCalc>;
  curse: { move: number; type: number };
  /** Move → user type that makes it a support move (Toxic for Poison types) */
  supportIfType: Map<number, number>;
  /** Move → user type that makes it a setup move (Rototiller, Flower Shield for Grass types) */
  setupIfType: Map<number, number>;
  /** Signature moves whose type follows the user's form (Judgment, Raging Bull...) */
  speciesType: Map<number, { species: string; type: "last" | number }>;
  abilityBoosts: Map<number, AbilityBoost>;
  weightMultiplier: Map<number, number>;
  bodyPurge: number;
  weightMoves: Set<number>;
}

/** How a move's real damage differs from its data (see variableCalcMoves in classic.json) */
export type VariableCalc =
  | "higherAttackStat"
  | "neutral"
  | "exclude"
  | "userDefense"
  | "targetAttack"
  | "hpScaled"
  | "statStages"
  | "weightCompare"
  | "targetWeight"
  | "slowerStronger"
  | "fasterStronger"
  | "typeLoss"
  | "userType"
  | "hiddenPower"
  | "targetHpScaled"
  | "lowHpStronger"
  | "friendship"
  | "fixedLevel";

/** An ability that boosts some attacks (abilityMoveBoosts in classic.json) */
export interface AbilityBoost {
  /** Move tag number the boost applies to */
  tag?: number;
  /** Move types the boost applies to */
  types?: Set<number>;
  /** Move category the boost applies to */
  cat?: 0 | 1;
  /** Multiplies the attacking stat (every move of that category) */
  stat?: "atk" | "spa";
  /** Skins: moves of fromType (-1 = any) become toType */
  fromType?: number;
  toType?: number;
  /** STAB multiplier (Adaptability) */
  stab?: number;
  mult: number;
  condition?: "status" | "lowHp" | "sun" | "sand" | "ally";
}

export class ConfigError extends Error {}

export function resolveConfig(dex: Dex, raw: ClassicConfig = classicJson): ResolvedConfig {
  const missing: string[] = [];
  const ab = (n: string) => {
    const f = dex.fid("ability", n);
    if (f < 0) missing.push(`특성 "${n}"`);
    return f;
  };
  const mv = (n: string) => {
    const f = dex.fid("move", n);
    if (f < 0) missing.push(`기술 "${n}"`);
    return f;
  };
  const ty = (n: string) => {
    const f = dex.fid("type", n);
    if (f < 0) missing.push(`타입 "${n}"`);
    return f;
  };

  const abilityEffects = new Map<number, AbilityEffect>();
  for (const [name, e] of Object.entries(abilityEffectsJson.abilities) as [
    string,
    { multiplier?: Record<string, number>; superEffective?: number; onlySuperEffective?: boolean; notes?: string[] },
  ][]) {
    abilityEffects.set(ab(name), {
      multiplier: new Map(Object.entries(e.multiplier ?? {}).map(([t, m]) => [ty(t), m])),
      superEffective: e.superEffective,
      onlySuperEffective: e.onlySuperEffective,
      notes: e.notes ?? [],
    });
  }

  const offenseAbilities = new Map<number, number>();
  for (const [name, v] of Object.entries(raw.offenseAbilities)) {
    if (name.startsWith("_")) continue;
    offenseAbilities.set(ab(name), v as number);
  }

  const tag = (n: string) => {
    const i = dex.data.tagNames.indexOf(n);
    if (i < 0) missing.push(`태그 "${n}"`);
    return i;
  };
  const entries = <T,>(o: Record<string, T>) => Object.entries(o).filter(([k]) => !k.startsWith("_"));

  const forceCategory = new Map<string, "atk" | "spa">();
  for (const [name, v] of entries(raw.category.forceCategory as Record<string, string>)) {
    if (!dex.species.some((s) => s.name === name)) missing.push(`포켓몬 "${name}"`);
    if (v !== "물리" && v !== "특수") missing.push(`forceCategory 값 "${v}" (물리 또는 특수)`);
    forceCategory.set(name, v === "물리" ? "atk" : "spa");
  }
  const chargeSkip = new Map<number, Set<number>>(
    entries(raw.charge.skip as Record<string, string[]>).map(([a, ms]) => [ab(a), new Set(ms.map(mv))]),
  );
  const variableCalc = new Map<number, VariableCalc>(
    entries(raw.variableCalcMoves as Record<string, string>).map(([m, k]) => [mv(m), k as VariableCalc]),
  );
  const cm = raw.conditionalMoves;
  const speciesType = new Map<number, { species: string; type: "last" | number }>(
    entries(cm.speciesType as Record<string, { species: string; type: string }>).map(([m, v]) => [
      mv(m),
      { species: v.species, type: v.type === "last" ? "last" : ty(v.type) },
    ]),
  );
  const abilityBoosts = new Map<number, AbilityBoost>();
  for (const [name, b] of entries(
    raw.abilityMoveBoosts as Record<
      string,
      { tag?: string; types?: string[]; cat?: string; stat?: string; fromType?: string; toType?: string; stab?: number; mult?: number; condition?: string }
    >,
  )) {
    abilityBoosts.set(ab(name), {
      tag: b.tag == null ? undefined : tag(b.tag),
      types: b.types && new Set(b.types.map(ty)),
      cat: b.cat == null ? undefined : b.cat === "물리" ? 0 : 1,
      stat: b.stat as AbilityBoost["stat"],
      fromType: b.fromType == null ? undefined : b.fromType === "*" ? -1 : ty(b.fromType),
      toType: b.toType == null ? undefined : ty(b.toType),
      stab: b.stab,
      mult: b.mult ?? 1,
      condition: b.condition as AbilityBoost["condition"],
    });
  }

  const resolved: ResolvedConfig = {
    raw,
    excludePriority: new Set(raw.fast.excludePriorityMoves.map(mv)),
    recoveryMoves: new Set(raw.tank.recoveryMoves.map(mv)),
    physTankAbilities: new Set(raw.tank.physAbilities.map(ab)),
    specTankAbilities: new Set(raw.tank.specAbilities.map(ab)),
    healAbilities: new Set(raw.tank.healAbilities.map(ab)),
    supportMoves: new Set(raw.support.moves.map(mv)),
    supportAbilities: new Set(raw.support.abilities.map(ab)),
    multiHitAbilities: new Set(raw.multi.multiHitAbilities.map(ab)),
    excludeMultiMoves: new Set(raw.multi.excludeMoves.map(mv)),
    movesetExclude: new Set(raw.moveset.excludeMoves.map(mv)),
    recoilImmuneAbilities: new Set(raw.moveset.recoilImmuneAbilities.map(ab)),
    drawbackAbilities: new Map(
      Object.entries(raw.drawbackAbilities)
        .filter(([k]) => !k.startsWith("_"))
        .map(([k, v]) => [ab(k), v as number]),
    ),
    offenseAbilities,
    synergyPairs: raw.synergyPairs.pairs.map((p) => ({
      abilities: [ab(p.abilities[0]), ab(p.abilities[1])] as [number, number],
      bonus: p.bonus,
      label: p.label,
    })),
    abilityEffects,
    hybridSpecies: new Set(raw.hybrid.species),
    forceCategory,
    chargeStatUp: new Set(raw.charge.statUpMoves.map(mv)),
    chargeHiding: new Set(raw.charge.hidingMoves.map(mv)),
    chargeSkip,
    variableCalc,
    curse: { move: mv(cm.curse.move), type: ty(cm.curse.type) },
    supportIfType: new Map(entries(cm.supportIfType as Record<string, string>).map(([m, t]) => [mv(m), ty(t)])),
    setupIfType: new Map(entries(cm.setupIfType as Record<string, string>).map(([m, t]) => [mv(m), ty(t)])),
    speciesType,
    abilityBoosts,
    weightMultiplier: new Map(entries(raw.weight.abilityMultiplier as Record<string, number>).map(([a, m]) => [ab(a), m])),
    bodyPurge: mv(raw.weight.bodyPurge),
    weightMoves: new Set(raw.weight.weightMoves.map(mv)),
  };
  for (const n of raw.hybrid.species) if (!dex.species.some((s) => s.name === n)) missing.push(`포켓몬 "${n}"`);
  if (missing.length) throw new ConfigError(`설정 파일의 이름을 도감에서 찾지 못했습니다: ${missing.join(", ")}`);
  return resolved;
}
