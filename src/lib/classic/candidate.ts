// 보유 스타터 하나를 "클래식에서 어떻게 쓸 수 있는가"로 평가한다.
// 진화 후 형태(최종형)를 기준으로 타입·특성·기술·종족값을 보고, 역할 점수와 이유를 만든다.
import { TAG, type Dex, type DexSpecies, type MoveInfo } from "../dex";
import { NATURE_EFFECT, NATURE_NAMES } from "../rules";
import type { OwnedStarter } from "../starters";
import type { TypeMatrix } from "../typeChart";
import { typeMultiplier } from "../typeChart";
import type { ResolvedConfig } from "./config";
import {
  OHKO_TAG,
  SELF_ALL,
  SELF_ATK,
  SELF_DEF,
  SELF_SPA,
  SELF_SPD,
  SELF_SPE,
  SELF_STAT_MAX,
  chargeSkipped,
  decideCategory,
  effectiveMove,
  isHybridStats,
  isRecoil,
  isSupportMove,
  procsFor,
  setupMoves,
  statMult,
  type CategoryResult,
  type HybridRule,
  type MoveCtx,
  type MoveSource,
  type PoolMove,
  type Reason,
} from "./usage";

export { isHybridStats, type HybridRule, type Reason };

export type Role =
  | "fastPhys"
  | "fastSpec"
  | "sweeperPhys"
  | "sweeperSpec"
  | "spread"
  | "boss"
  | "physTank"
  | "specTank"
  | "support";
export const ROLES: Role[] = [
  "fastPhys",
  "fastSpec",
  "sweeperPhys",
  "sweeperSpec",
  "spread",
  "boss",
  "physTank",
  "specTank",
  "support",
];
export const ROLE_NAMES: Record<Role, string> = {
  fastPhys: "물리 선공형",
  fastSpec: "특수 선공형",
  sweeperPhys: "물리 스위퍼",
  sweeperSpec: "특수 스위퍼",
  spread: "광역기",
  boss: "보스 대응",
  physTank: "물리막이",
  specTank: "특수막이",
  support: "서포터",
};
/** 공격 역할 (파티에 최소 1마리 필요) */
export const ATTACK_ROLES: Role[] = ["fastPhys", "fastSpec", "sweeperPhys", "sweeperSpec"];
/** 역할이 쓰는 공격 능력치 (물리 atk, 특수 spa). 공격 분류와 상관없는 역할은 null */
export const roleStat = (r: Role | null): "atk" | "spa" | null =>
  r === "fastPhys" || r === "sweeperPhys" ? "atk" : r === "fastSpec" || r === "sweeperSpec" ? "spa" : null;
const isFast = (r: Role | null) => r === "fastPhys" || r === "fastSpec";
/** 공격 역할 점수 중 가장 높은 것 */
/** 역할을 "맡았다"고 보는 최소 점수 */
export const ROLE_THRESHOLD = 0.5;
export const attackScore = (c: { roles: Record<Role, RoleResult> }) =>
  Math.max(...ATTACK_ROLES.map((r) => c.roles[r].score));

export interface RoleResult {
  /** 0~1 */
  score: number;
  reasons: Reason[];
}

export function reasonText(r: Reason, name: (fid: number) => string): string {
  return [r.text, r.refs?.map(name).join("·")].filter(Boolean).join(" ");
}

export interface AbilityPick {
  fid: number;
  name: string;
  slot: "특성1" | "특성2" | "숨겨진 특성";
}

/** 추천 기술 한 칸: 기술 fid 와 고른 이유 */
export interface MovePick {
  fid: number;
  why: string;
  /** Moves that fit this slot about as well ("A or B") */
  alts?: number[];
}

/** 특성 선택 기준: 기본은 화력, 막이·서포터가 주 역할이면 그 역할에 맞는 특성을 다시 고른다 */
type AbilityFocus = "offense" | "physTank" | "specTank" | "support";
const isTank = (r: Role | AbilityFocus | null): r is "physTank" | "specTank" => r === "physTank" || r === "specTank";

type MoveEntry = readonly [number, MoveInfo];

export interface Candidate {
  owned: OwnedStarter;
  /** 평가 기준이 된 진화 후 형태 */
  form: DexSpecies;
  /** 평가 형태의 타입 fid */
  types: number[];
  /** 메가진화·거다이맥스·폼 변화 형태 (평가 형태와 같은 종) */
  specialForms: DexSpecies[];
  /** 물리·특수 겸용: 물리·특수 기술을 모두 역할·기술 평가에 넣는다 (아니면 주 공격 분류 기술만) */
  hybrid: boolean;
  /** How it is played (the evidence decision, or the player's choice) */
  play: Play;
  /** Ways the player can choose from (one entry: no choice) */
  playOptions: Play[];
  ability: AbilityPick;
  /** 특성을 고른 이유 */
  abilityWhy: string;
  passive: { fid: number | null; name: string; active: boolean };
  /** 실제로 켜지는 특성 (선택 특성 + 해금된 패시브) */
  activeAbilities: number[];
  /** 레벨업·진화·기억버섯·해금 알기술로 쓸 수 있는 기술 */
  moves: Set<number>;
  offenseStat: "atk" | "spa";
  roles: Record<Role, RoleResult>;
  /** 공격 타입 fid → 받는 배율 (특성 반영) */
  defense: number[];
  /** 방어 계산에 반영되지 않는 특성 효과 메모 */
  defenseNotes: string[];
  /** 공격 타입별로 특성 때문에 배율이 바뀐 이유 (바뀌지 않았으면 빈 문자열) */
  defenseWhy: string[];
  nature: { index: number; name: string; why: string } | null;
  /** 가장 점수가 높은 역할 (없으면 null). 기술·성격·특성 추천의 기준 */
  primaryRole: Role | null;
  /** 주 역할에 맞춘 추천 기술 (최대 4개) */
  moveset: MovePick[];
  /** 역할별 추천 기술·성격. 파티에서 다른 포지션을 맡으면 그 포지션 것을 쓴다 */
  builds: Record<Role, { moveset: MovePick[]; nature: Candidate["nature"]; final: MovePick[] }>;
  /** Final moveset for the main role: level-up, egg moves and TMs (moves learned during the run) */
  finalMoveset: MovePick[];
  /** How each recommended move is learned ("알기술", "레어 알기술", "Lv.48", "진화", "기술머신") */
  moveSource: Record<number, string>;
  /** 개별 평가 점수 */
  value: number;
  /** 해금 상태·성격 등 품질 관련 설명 */
  notes: string[];
  /** 시작 형태와 평가 형태의 타입이 다를 때 설명 */
  typeChange: string | null;
  /** How this Pokemon is usually played: attack category, offense / defense build, extra positions */
  usage: Usage;
}

/** Usage judgment (prompts/role-logic-redesign.md): category → build → roles */
export interface Usage {
  category: CategoryResult;
  build: { focus: BuildFocus; scores: { offense: number; defense: number }; reasons: Reason[] };
  /** Positions this Pokemon can hold together with its main one (a defensive tank that also disrupts → support) */
  secondaryRoles: Role[];
}
export type BuildFocus = "offense" | "defense" | "balanced";

const STAT_INDEX = { hp: 0, atk: 1, def: 2, spa: 3, spd: 4, spe: 5 } as const;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** How the player plays a form: physical, special or hybrid (both categories in the moveset) */
export type Play = "atk" | "spa" | "hybrid";
export const PLAY_NAMES: Record<Play, string> = { atk: "물리", spa: "특수", hybrid: "하이브리드" };

/** Result of the physical / special decision for one form */
export interface OffenseKind {
  /** Main attacking stat */
  offenseStat: "atk" | "spa";
  /** Either category is a real option (the player picks one with the nature): evaluate both */
  hybrid: boolean;
  /** Why the main category is not simply the higher stat */
  note: string | null;
  category: CategoryResult;
  /** Ways the player can choose to play it: all three when hybrid, both categories when the lower one is viable */
  options: Play[];
}

/**
 * Physical / special split, shared by the recommender and the species detail. In PokeRogue the nature is
 * picked before the run, so a Pokemon is played as one or the other; "hybrid" means either is a real option.
 *   - category.forceCategory (user list) fixes the category.
 *   - Config exception list (hybrid.species, e.g. Dragonite) → hybrid.
 *   - A mega / form change whose own main category differs (e.g. Garchomp → Mega Z) → hybrid.
 *   - Otherwise the evidence decision (decideCategory).
 * `ctxFor` gives the move context (form + its abilities) of each form.
 */
export function offenseKind(
  form: DexSpecies,
  specialForms: DexSpecies[],
  pool: PoolMove[],
  ctxFor: (f: DexSpecies) => MoveCtx,
  /** Name of the base form (same species, form 0) for the exception list */
  baseName?: string,
): OffenseKind {
  const ctx = ctxFor(form);
  const rule = ctx.cfg.raw.hybrid;
  const category = decideCategory(ctx, pool);
  if (category.forced) return { offenseStat: category.stat, hybrid: false, note: null, category, options: [category.stat] };
  // A mega / form change played the other way (Garchomp → Mega Z) makes both categories real options.
  // Only forms with real offense (higher stat >= minOffense) count, so 60/60 → Mega 60/80 does not.
  const real = (f: DexSpecies) => Math.max(f.stats[1], f.stats[3]) >= rule.minOffense;
  // Forms keep the earlier rule: the higher stat (the evidence decision only on a tie)
  const formStat = (f: DexSpecies) =>
    f.stats[1] > f.stats[3] ? "atk" : f.stats[3] > f.stats[1] ? "spa" : decideCategory(ctxFor(f), pool).stat;
  const byForm = real(form) && specialForms.filter(real).some((f) => formStat(f) !== category.stat);
  // The exception list names a species; its megas / form changes (Mega Dragonite) stay hybrid too
  const listed = ctx.cfg.hybridSpecies.has(form.name) || (baseName != null && ctx.cfg.hybridSpecies.has(baseName));
  if (listed) category.reasons.push({ text: "겸용 예외 목록" });
  if (byForm) category.reasons.push({ text: "메가진화·폼 변화로 주 분류가 바뀜" });
  const hybrid = category.hybrid || listed || byForm;
  category.hybrid = hybrid;
  const main = category.stat;
  const low = main === "atk" ? "spa" : "atk";
  const c = ctx.cfg.raw.category;
  const lowViable =
    category.decent[low] >= c.minLowMoves && category.scores[low] >= category.scores[main] * c.choiceRatio;
  const options: Play[] = hybrid ? [main, low, "hybrid"] : lowViable ? [main, low] : [main];
  return { offenseStat: main, hybrid, note: category.note, category, options };
}

/** Learn-code → move source (egg moves 201-208, TMs 209-211, everything else level-up / evolution / relearn) */
const sourceOfCode = (code: number): MoveSource => (code >= 209 ? "tm" : code >= 201 ? "egg" : "level");
const SOURCE_RANK: Record<MoveSource, number> = { tm: 0, level: 1, egg: 2 };
/** Three-hit moves whose hits grow 1x / 2x / 3x (each hit checks accuracy) */
const ESCALATING_HITS = new Set(["트리플악셀", "트리플킥"]);

function addMove(out: Map<number, MoveSource>, fid: number, s: MoveSource) {
  const cur = out.get(fid);
  if (cur == null || SOURCE_RANK[s] > SOURCE_RANK[cur]) out.set(fid, s);
}

function toPool(src: Map<number, MoveSource>, dex: Dex): PoolMove[] {
  const out: PoolMove[] = [];
  for (const [fid, source] of src) {
    const m = dex.move(fid);
    if (m && !m.tags.includes(TAG.NOT_IMPLEMENTED)) out.push({ fid, m, source });
  }
  return out;
}

/**
 * Every move a form can learn with its source: level-up, evolution and relearn of the form and its earlier
 * stages, all four egg moves of the line (unlocked or not) and its TMs. Used to judge physical / special.
 */
export function learnablePool(form: DexSpecies, family: DexSpecies[], dex: Dex): PoolMove[] {
  const base = family.find((f) => f.id === form.id && f.form === 0) ?? form;
  const lineage = family.filter((f) => f.form === 0 && (f === base || f.starter || (!f.starter && !f.final)));
  const src = new Map<number, MoveSource>();
  for (const f of [form, ...lineage]) {
    for (const [k, code] of Object.entries(f.moves)) addMove(src, Number(k), sourceOfCode(code));
    for (const fid of f.eggMoves) addMove(src, fid, "egg");
  }
  return toPool(src, dex);
}

/** Abilities a form would have with everything unlocked: the one giving the strongest attacking side, + passive */
function bestAbilities(dex: Dex, cfg: ResolvedConfig, form: DexSpecies, family: DexSpecies[], pool: PoolMove[]): number[] {
  const starter = family.find((f) => f.starter) ?? form;
  const passive = form.abilities.passive ?? starter.abilities.passive;
  const options = [form.abilities.a1, form.abilities.a2, form.abilities.ha].filter((a): a is number => a != null);
  let best: number[] = [form.abilities.a1];
  let bestV = -1;
  for (const a of options) {
    const abilities = passive != null && passive !== a ? [a, passive] : [a];
    const c = decideCategory({ dex, cfg, form, abilities }, pool);
    const v = Math.max(c.scores.atk, c.scores.spa);
    if (v > bestV) {
      bestV = v;
      best = abilities;
    }
  }
  return best;
}

/**
 * offenseKind for one form in the species detail (no save: abilities as if unlocked). A base form also looks at
 * its megas / form changes (Raichu: Mega X physical, Mega Y special → mixed); a mega's own detail looks only at itself.
 */
export function speciesOffenseKind(form: DexSpecies, family: DexSpecies[], dex: Dex, cfg: ResolvedConfig): OffenseKind {
  const specialForms = form.form === 0 ? family.filter((f) => f.id === form.id && f.form >= 1 && f.form <= 4) : [];
  const pool = learnablePool(form, family, dex);
  const baseName = family.find((f) => f.id === form.id && f.form === 0)?.name;
  return offenseKind(form, specialForms, pool, (f) => ({ dex, cfg, form: f, abilities: bestAbilities(dex, cfg, f, family, pool) }), baseName);
}

export class CandidateBuilder {
  constructor(
    private readonly dex: Dex,
    private readonly cfg: ResolvedConfig,
    private readonly chart: TypeMatrix,
    /** 챌린지에서 쓸 수 있는 형태인가 (단일 타입·세대 챌린지는 그 타입·세대인 형태로만 싸울 수 있다) */
    private readonly allow: (f: DexSpecies) => boolean = () => true,
    /** 스타터에서 진화해 닿는 종 (공식 진화 데이터, 리전폼 진화 포함). 없으면 같은 계열에서 추정한다 */
    private readonly evolutionLine?: (id: number) => number[],
  ) {}

  /** 진화 갈래가 여러 개면(이브이 등) 가장 점수가 높은 갈래를 고른다. only 를 주면 그 형태로만 평가한다 */
  build(owned: OwnedStarter, only?: DexSpecies, play?: Play): Candidate {
    let best: Candidate | null = null;
    for (const form of only ? [only] : this.targetForms(owned)) {
      let c = this.evaluate(owned, form, "offense", play);
      // 막이·서포터가 주 역할이면 그 역할에 맞는 특성으로 다시 평가해 본다
      if (isTank(c.primaryRole) || c.primaryRole === "support") {
        const again = this.evaluate(owned, form, c.primaryRole, play);
        if (again.ability.fid !== c.ability.fid && again.primaryRole === c.primaryRole) c = again;
      }
      if (!best || c.value > best.value) best = c;
    }
    return best!;
  }

  /** 사용자가 고를 수 있는 최종 형태: 진화 갈래별 최종형과 그 메가진화·거다이맥스·폼 변화 */
  pickableForms(owned: OwnedStarter): DexSpecies[] {
    // 지가르데처럼 최종형 여러 개가 같은 폼 변화를 공유하면 한 번만 넣는다
    return [
      ...new Set(
        this.targetForms(owned).flatMap((f) => [
          f,
          ...owned.family.filter((s) => s.id === f.id && s.form >= 1 && s.form <= 4 && this.allow(s)),
        ]),
      ),
    ];
  }

  private targetForms(owned: OwnedStarter): DexSpecies[] {
    const regional = owned.speciesId >= 2000;
    const line = this.evolutionLine ? new Set(this.evolutionLine(owned.speciesId)) : null;
    // 기본 이미지 키(= SpeciesId)인 형태만 진화 결과로 본다. 스타모빌 같은 별도 폼은 제외.
    // 진화 데이터가 있으면 실제로 진화해 닿는 종만 (브케인 → 히스이 블레이범 같은 리전폼 진화 포함)
    const evo = (f: DexSpecies) =>
      f.form === 0 && f.img === String(f.id) && (line ? line.has(f.id) : regional || f.id < 2000);
    const finals = owned.family.filter((f) => f.final && evo(f) && this.allow(f));
    if (finals.length) return finals;
    // 챌린지에 맞는 최종형이 없으면 맞는 진화 단계 중 종족값이 가장 높은 것
    const byBst = (a: DexSpecies, b: DexSpecies) => b.bst - a.bst;
    const stages = owned.family.filter((f) => evo(f) && this.allow(f)).sort(byBst);
    if (stages.length) return [stages[0]];
    // 폼 변화로만 챌린지에 맞는 경우 (원시회귀 그란돈, 태양의 모습 캐스퐁 등)이나 잡아 둔 다른 스타팅 형태.
    // 스타모빌처럼 플레이어가 쓸 수 없는 별도 폼은 넣지 않는다
    const usable = (f: DexSpecies) =>
      (f.form >= 1 && f.form <= 4) || (f.starter && owned.formStatus[f.idx] === "caught");
    const forms = owned.family.filter((f) => this.allow(f) && usable(f)).sort(byBst);
    return forms.length ? [forms[0]] : [owned.dex];
  }

  private evaluate(owned: OwnedStarter, form: DexSpecies, focus: AbilityFocus, chosenPlay?: Play): Candidate {
    const { dex, cfg } = this;
    const raw = cfg.raw;
    const [, atk, , spa, , spe] = form.stats;
    const types = form.types;

    // ── 기술: 레벨업(진화 전 형태 포함)·진화·기억버섯 + 해금 알기술 (기술머신은 역할 판정에 넣지 않는다)
    const moves = new Set<number>();
    const src = new Map<number, MoveSource>();
    // 메가진화 등 폼 변화 형태로 평가할 때는 그 기본 형태의 기술도 쓴다
    const lineage = owned.family.filter(
      (f) =>
        f.form === 0 &&
        (f === owned.dex || f === form || (f.id === form.id && f.img === String(f.id)) || (!f.starter && !f.final)),
    );
    const levelOf = new Map<number, number>();
    for (const f of lineage) {
      for (const [k, code] of Object.entries(f.moves)) {
        if (code > 200) continue;
        addMove(src, Number(k), "level");
        const prev = levelOf.get(Number(k));
        // evolution (0) over levels, the lowest level otherwise, relearn (-1) only if nothing else
        if (prev == null || prev === -1 || (code !== -1 && code < prev)) levelOf.set(Number(k), code);
      }
    }
    owned.eggMoves.forEach((m) => m.unlocked && addMove(src, m.fid, "egg"));
    const rolePool = toPool(src, dex);
    rolePool.forEach((p) => moves.add(p.fid));
    const rawList: MoveEntry[] = rolePool.map((p) => [p.fid, p.m] as const);
    const learnable = learnablePool(form, owned.family, dex);

    // ── 특성: 해금된 칸 중 가장 쓸모 있는 것 + 패시브
    const passiveFid = form.abilities.passive ?? owned.dex.abilities.passive;
    const passiveActive = owned.passive.unlocked && passiveFid != null;
    const slots: [AbilityPick["slot"], number | null, boolean][] = [
      ["특성1", form.abilities.a1, owned.abilities.a1.unlocked],
      ["특성2", form.abilities.a2, !!owned.abilities.a2?.unlocked],
      ["숨겨진 특성", form.abilities.ha, !!owned.abilities.hidden?.unlocked],
    ];
    const fids = new Set(rolePool.map((p) => p.fid));
    let ability: AbilityPick | null = null;
    let abilityScore = -Infinity;
    for (const [slot, fid, unlocked] of slots) {
      if (fid == null || !unlocked) continue;
      const s = this.abilityValue(fid, passiveActive ? passiveFid : null, focus, fids);
      if (s > abilityScore) {
        abilityScore = s;
        ability = { fid, name: dex.name(fid), slot };
      }
    }
    if (!ability) ability = { fid: form.abilities.a1, name: dex.name(form.abilities.a1), slot: "특성1" };
    const activeAbilities = passiveActive ? [ability.fid, passiveFid!] : [ability.fid];
    const ctx: MoveCtx = { dex, cfg, form, abilities: activeAbilities, ivs: owned.ivs };

    // ── Physical / special split (see offenseKind). Special forms use their own fixed ability + the passive
    const specialForms = owned.family.filter((f) => f.id === form.id && f.form >= 1 && f.form <= 4 && this.allow(f));
    // A mega / form change judged on its own does not look at the other forms (like the species detail)
    const kind = offenseKind(form, form.form === 0 ? specialForms : [], learnable, (f) =>
      f === form ? ctx : { ...ctx, form: f, abilities: passiveActive ? [f.abilities.a1, passiveFid!] : [f.abilities.a1] },
      owned.family.find((f) => f.id === form.id && f.form === 0)?.name,
    );
    // The player's choice (only among the options for this form) replaces the evidence decision
    const defaultPlay: Play = kind.hybrid ? "hybrid" : kind.offenseStat;
    const play = chosenPlay && kind.options.includes(chosenPlay) ? chosenPlay : defaultPlay;
    if (play !== defaultPlay) {
      kind.offenseStat = play === "hybrid" ? kind.offenseStat : play;
      kind.hybrid = play === "hybrid";
      kind.note = null;
      kind.category = {
        ...kind.category,
        stat: kind.offenseStat,
        hybrid: kind.hybrid,
        note: null,
        reasons: [{ text: `${PLAY_NAMES[play]}형 직접 선택` }, ...kind.category.reasons],
      };
    }
    const { offenseStat, hybrid, note: hybridNote } = kind;
    const mainCat = offenseStat === "atk" ? 0 : 1;

    // Moves as they really work for this Pokemon: special calculations, skins, ability boosts and charging are
    // folded into power / type / category; Body Press and Foul Play (not the user's attack) get power 0 here.
    const hasSetup = setupMoves(ctx, rolePool, SELF_ATK, 0).length + setupMoves(ctx, rolePool, SELF_SPA, 1).length > 0;
    const adjust = (fid: number, m: MoveInfo): MoveInfo => {
      if (m.cat === 2) return { ...m, procs: procsFor(ctx, fid, m) };
      const e = effectiveMove(ctx, fid, m, hasSetup);
      if (!e || e.statKind) return { ...m, power: 0 };
      // STAB beyond ×1.5 (Adaptability) is folded into power so the role code's ×1.5 stays right
      const extra = e.stab > 1.5 ? e.stab / 1.5 : 1;
      return { ...m, cat: e.neutral ? mainCat : e.cat, type: e.type, power: Math.round(e.power * e.mult * extra) };
    };
    const moveList: MoveEntry[] = rawList.map(([fid, m]) => [fid, adjust(fid, m)] as const);
    /** 역할·기술 평가에 쓰는 기술: 변화기 + 쓸 분류의 공격기 */
    const usableList = moveList.filter(([, m]) => m.cat === 2 || hybrid || m.cat === mainCat);
    /** Body Press / Foul Play: attacks that do not use the user's attack (defensive builds' attack) */
    const statAttacks = rawList.filter(([fid]) => {
      const k = cfg.variableCalc.get(fid);
      return k === "userDefense" || k === "targetAttack";
    });

    // ── 역할 판정
    const roles = {} as Record<Role, RoleResult>;
    const healAbs = activeAbilities.filter((a) => cfg.healAbilities.has(a));
    // 물리·특수 공격 역할별로 찾은 기술 (기술 추천에 다시 쓴다)
    const prioMoves: Record<"atk" | "spa", MoveEntry[]> = { atk: [], spa: [] };
    const setupList: Record<"atk" | "spa", MoveEntry[]> = { atk: [], spa: [] };
    let spreadMoves: MoveEntry[] = [];
    let multiHitMoves: MoveEntry[] = [];
    const recMoves = moveList.filter(([f]) => cfg.recoveryMoves.has(f));
    const supMoves = moveList.filter(([f]) => isSupportMove(ctx, f));
    // Disruption for a tank that also supports: support moves only (Curse counts only for Ghost types; for others
    // it is an attack / defense setup move)
    const disruptMoves = supMoves;

    // 물리·특수 공격 역할: 겸용이면 둘 다, 아니면 주 분류만 판정한다 (다른 쪽은 점수 0)
    const cats: ("atk" | "spa")[] = hybrid ? ["atk", "spa"] : [offenseStat];
    const syn = this.synergy(activeAbilities);
    for (const k of ["atk", "spa"] as const) {
      const fastRole: Role = k === "atk" ? "fastPhys" : "fastSpec";
      const sweepRole: Role = k === "atk" ? "sweeperPhys" : "sweeperSpec";
      if (!cats.includes(k)) {
        roles[fastRole] = { score: 0, reasons: [] };
        roles[sweepRole] = { score: 0, reasons: [] };
        continue;
      }
      const catNo = k === "atk" ? 0 : 1;
      const offK = Math.round((k === "atk" ? atk : spa) * statMult(ctx, k).mult);
      const statName = k === "atk" ? "공격" : "특공";

      // 선공형: 자속 선공기, 또는 높은 스피드 + 높은 화력
      {
        const reasons: Reason[] = [];
        let score = 0;
        if (spe >= raw.fast.minSpeed && offK >= raw.fast.minOffense) {
          score = 0.6 + clamp01((spe - raw.fast.minSpeed) / 60) * 0.3;
          reasons.push({ text: `스피드 ${spe} · ${statName} ${offK}` });
        }
        const prio = moveList.filter(
          ([fid, m]) =>
            m.cat === catNo && m.priority > 0 && m.power >= raw.fast.priorityMinPower &&
            types.includes(m.type) && !cfg.excludePriority.has(fid),
        );
        prioMoves[k] = prio;
        if (prio.length) {
          score = Math.max(score, 0.5) + 0.25;
          reasons.push({ text: "자속 선공기", refs: prio.map(([f]) => f) });
        }
        roles[fastRole] = { score: clamp01(score), reasons };
      }

      // 스위퍼: 고종족값, 랭크업 기술, 특성/패시브 시너지
      {
        const reasons: Reason[] = [];
        let score = 0;
        if (form.bst >= raw.sweeper.legendBst && offK >= raw.sweeper.legendMinOffense && spe >= raw.sweeper.legendMinSpeed) {
          score = 0.7;
          reasons.push({ text: `종족값 ${form.bst}` });
        }
        const offProc = k === "atk" ? SELF_ATK : SELF_SPA;
        const setup = moveList.filter(([, m]) =>
          m.procs.some(
            ([chance, eff, stages]) =>
              stages > 0 && (chance === -1 || chance >= 100) &&
              (eff === offProc || eff === SELF_ALL || (eff === SELF_SPE && m.cat === 2)),
          ) && (m.cat === 2 || (m.power > 0 && m.cat === catNo)),
        );
        const strongSetup = setup.filter(([, m]) =>
          m.cat === 2 && m.procs.some(([, eff, st]) => (eff === offProc && st >= 2) || eff === SELF_ALL) ||
          m.procs.filter(([, eff, st]) => st > 0 && (eff === offProc || eff === SELF_SPE)).length >= 2,
        );
        // 강한 랭크업기(칼춤·나쁜음모·껍질깨기 등)를 앞에 둔다
        setupList[k] = [...strongSetup, ...setup.filter((x) => !strongSetup.includes(x))];
        if (offK >= raw.sweeper.setupMinOffense && setup.length) {
          score = Math.max(score, strongSetup.length ? 0.7 : 0.5);
          const shown = (strongSetup.length ? strongSetup : setup).slice(0, 3);
          reasons.push({ text: "랭크업", refs: shown.map(([f]) => f) });
        }
        if (syn.bonus > 0) {
          score += Math.min(0.4, syn.bonus * 0.08);
          reasons.push(...syn.labels);
        }
        roles[sweepRole] = { score: clamp01(score), reasons };
      }
    }

    // 광역기: 상대 둘(더블배틀)을 한 번에 치는 기술. 주 분류만 보고, 겸용이면 부 분류를 낮게 본다
    {
      const reasons: Reason[] = [];
      let score = 0;
      const spread = moveList.filter(
        ([fid, m]) =>
          m.cat !== 2 && (m.cat === mainCat || hybrid) && m.power >= raw.multi.spreadMinPower &&
          !cfg.excludeMultiMoves.has(fid) &&
          (m.tags.includes(TAG.TARGET_ALL_ENEMIES) || m.tags.includes(TAG.TARGET_ALL_FIELD)),
      );
      const scaleOf = (m: MoveInfo) => (m.cat === mainCat ? 1 : raw.multi.lowSideScale);
      const stabSpread = spread.filter(([, m]) => types.includes(m.type)).sort((a, b) => scaleOf(b[1]) - scaleOf(a[1]));
      spreadMoves = [...stabSpread, ...spread.filter((x) => !stabSpread.includes(x))];
      if (stabSpread.length) {
        score = 0.7 * scaleOf(stabSpread[0][1]);
        reasons.push({ text: "자속 광역기", refs: stabSpread.slice(0, 3).map(([f]) => f) });
      } else if (spread.length) {
        score = 0.4 * Math.max(...spread.map(([, m]) => scaleOf(m)));
        reasons.push({ text: "광역기", refs: spread.slice(0, 2).map(([f]) => f) });
      }
      roles.spread = { score: clamp01(score), reasons };
    }

    // 보스 대응: 보스 실드를 여러 번 깎는 연속기 (자속, 또는 스킬링크·테크니션 같은 특성)
    {
      const reasons: Reason[] = [];
      let score = 0;
      const boostAbs = activeAbilities.filter((a) => cfg.multiHitAbilities.has(a));
      const boosted = boostAbs.length > 0;
      multiHitMoves = usableList.filter(([, m]) => {
        if (m.cat === 2 || m.power <= 0) return false;
        const hits = m.tags.includes(TAG.HIT_10) ? 10 : m.tags.includes(TAG.HIT_3) ? 3
          : m.tags.includes(TAG.HIT_2) ? 2 : m.tags.includes(TAG.HIT_2_5) ? (boosted ? 5 : 2) : 0;
        if (!hits) return false;
        const stab = types.includes(m.type);
        return (stab || boosted) && m.power * hits * (stab ? 1.5 : 1) >= raw.multi.multiHitMinTotalPower;
      });
      if (multiHitMoves.length) {
        score = boosted ? 0.7 : 0.5;
        reasons.push({ text: boosted ? "연속기(+특성)" : "연속기", refs: multiHitMoves.slice(0, 2).map(([f]) => f) });
        if (boosted) reasons.push({ text: "", refs: boostAbs });
      }
      roles.boss = { score: clamp01(score), reasons };
    }

    // 물리막이·특수막이: 내구(HP×방어 / HP×특방), 받는 피해를 줄이는 특성, 방어 랭크업기, 회복기
    const [hp, , def, , spd] = form.stats;
    const sure = (c: number) => c === -1 || c >= 100;
    // 방어(특방)를 2단계 이상, 또는 다른 능력치와 함께 올리는 변화기 (철벽·녹기·코튼가드·망각술·코스믹파워·저주 등)
    const bulkUp = (eff: number) =>
      moveList.filter(([, m]) => {
        if (m.cat !== 2) return false;
        const ups = m.procs.filter(([c, , st]) => st > 0 && sure(c));
        return ups.some(([, e, st]) => e === eff && st >= 2) || (ups.some(([, e]) => e === eff) && ups.length >= 2);
      });
    const defSetup = bulkUp(SELF_DEF);
    const spdSetup = bulkUp(SELF_SPD);
    const tankRole = (stat: number, statName: string, abilitySet: Set<number>, setup: MoveEntry[]): RoleResult => {
      const reasons: Reason[] = [];
      const min = raw.tank.minBulkProduct;
      const bulk = hp * stat;
      let score = 0;
      if (bulk >= min) {
        score = 0.5 + clamp01((bulk - min) / 10000) * 0.3;
        reasons.push({ text: `HP ${hp} · ${statName} ${stat}` });
      }
      // 특성·랭크업기만 있을 때는 너무 약한 포켓몬을 막이로 보지 않는다
      const bulkyEnough = bulk >= min * raw.tank.minBulkRatio;
      const abs = activeAbilities.filter((x) => abilitySet.has(x));
      if (abs.length && bulkyEnough) {
        score = score ? score + 0.15 : 0.5;
        reasons.push({ text: "", refs: abs });
      }
      if (setup.length && bulkyEnough) {
        score = score ? score + 0.15 : 0.5;
        reasons.push({ text: `${statName} 랭크업`, refs: setup.slice(0, 2).map(([f]) => f) });
      }
      if (score > 0 && recMoves.length) {
        score += 0.15;
        reasons.push({ text: "회복기", refs: recMoves.slice(0, 2).map(([f]) => f) });
      }
      // 재생력·포이즌힐 같은 회복 특성도 회복기처럼 버티는 힘을 늘린다
      if (score > 0 && healAbs.length) {
        score += 0.15;
        reasons.push({ text: "회복 특성", refs: healAbs });
      }
      return { score: clamp01(score), reasons };
    };
    roles.physTank = tankRole(def, "방어", cfg.physTankAbilities, defSetup);
    roles.specTank = tankRole(spd, "특방", cfg.specTankAbilities, spdSetup);

    // 서포터: 방해·강화 기술 (고스트의 저주, 독의 맹독 포함), 서포트 특성
    {
      const reasons: Reason[] = [];
      const sup = supMoves;
      let score = sup.length >= 3 ? 0.6 : sup.length === 2 ? 0.45 : sup.length === 1 ? 0.3 : 0;
      if (sup.length) reasons.push({ text: "", refs: sup.slice(0, 4).map(([f]) => f) });
      const supAb = activeAbilities.filter((a) => cfg.supportAbilities.has(a));
      if (supAb.length) {
        score += 0.3;
        reasons.push({ text: "", refs: supAb });
      }
      roles.support = { score: clamp01(score), reasons };
    }

    // ── 빌드 방향: 공격 특화 / 방어 특화. 방어 특화면 공격 역할을 낮추고 막이·서포터를 올린다
    const build = this.buildFocus({
      offStat: (offenseStat === "atk" ? atk : spa) * statMult(ctx, offenseStat).mult,
      spe,
      setup: setupList[offenseStat],
      prio: prioMoves[offenseStat],
      offenseAbilities: kind.category.reasons.flatMap((r) => (r.text === "특성 시너지" ? (r.refs ?? []) : [])),
      bulk: Math.max(hp * def, hp * spd),
      rec: recMoves,
      healAbs,
      tankAbs: activeAbilities.filter((a) => cfg.physTankAbilities.has(a) || cfg.specTankAbilities.has(a)),
      defSetup: [...defSetup, ...spdSetup],
      disrupt: disruptMoves,
      statAttacks,
    });
    const roleScale = build.focus === "balanced" ? {} : (raw.build.roleScale[build.focus] as Partial<Record<Role, number>>);
    for (const r of ROLES) if (roleScale[r] != null) roles[r].score = clamp01(roles[r].score * roleScale[r]!);

    // 단점 특성(게으름·슬로스타트 등)은 모든 역할 점수와 종족값 평가를 깎는다
    const drawback = cfg.drawbackAbilities.get(ability.fid) ?? 1;
    if (drawback < 1) {
      for (const r of ROLES) {
        if (roles[r].score > 0) {
          roles[r].score *= drawback;
          roles[r].reasons.push({ text: "단점 특성", refs: [ability.fid] });
        }
      }
    }

    // ── 주 역할에 맞춘 기술·성격·특성 이유
    const primaryRole = ROLES.reduce<Role | null>(
      (best, r) => (roles[r].score > 0 && (!best || roles[r].score > roles[best].score) ? r : best),
      null,
    );
    // A defensive tank with enough disruption also holds the support position (and a defensive supporter a tank one)
    const secondaryRoles: Role[] = [];
    if (build.focus === "defense" && disruptMoves.length >= raw.support.minDisruptForSecondary && primaryRole) {
      const bestTank: Role = roles.physTank.score >= roles.specTank.score ? "physTank" : "specTank";
      if (isTank(primaryRole) && roles.support.score >= ROLE_THRESHOLD) secondaryRoles.push("support");
      else if (primaryRole === "support" && roles[bestTank].score >= ROLE_THRESHOLD) secondaryRoles.push(bestTank);
    }
    // 기술 추천은 스타터 화면에서 고를 수 있는 기술만: 스타터 형태의 레벨 1~5 기술 + 해금 알기술
    // (게임의 getStarterMoves 와 같은 범위. 레벨 0 은 진화 기술이라 빠진다)
    const startSet = new Set(owned.eggMoves.filter((m) => m.unlocked).map((m) => m.fid));
    for (const [k, code] of Object.entries(owned.dex.moves)) if (code >= 1 && code <= 5) startSet.add(Number(k));
    const onlyStart = (l: MoveEntry[]) => l.filter(([f]) => startSet.has(f));
    // Every category: off-category attacks only fill slots the main category cannot (scored ×0.6)
    const startList = onlyStart(moveList);
    // Final moveset: everything learned during the run (level-up, unlocked egg moves) plus TMs
    const inMoves = new Set(moveList.map(([f]) => f));
    const tmList: MoveEntry[] = learnable
      .filter((p) => p.source === "tm" && !inMoves.has(p.fid))
      .map((p) => [p.fid, adjust(p.fid, p.m)] as const);
    const finalList = [...moveList, ...tmList];
    const moveSource: Record<number, string> = {};
    const eggIdx = new Map(owned.eggMoves.map((e, i) => [e.fid, i]));
    for (const [f] of finalList) {
      const lv = levelOf.get(f);
      moveSource[f] = eggIdx.has(f)
        ? eggIdx.get(f) === 3 ? "레어 알기술" : "알기술"
        : lv != null ? lv === 0 ? "진화" : lv === -1 ? "기억버섯" : `Lv.${lv}` : "기술머신";
    }
    // Egg moves are there from the start, level-up moves surely come, Memory Mushroom moves need the item, TMs may never show up
    const srcRank = (f: number) => {
      const s = moveSource[f] ?? "기술머신";
      return s.includes("알기술") ? 0 : s === "기억버섯" ? 2 : s === "기술머신" ? 3 : 1;
    };
    const fullLists = (k: "atk" | "spa") => ({
      prio: prioMoves[k],
      setup: setupList[k],
      defSetup,
      spdSetup,
      spread: spreadMoves,
      multiHit: multiHitMoves,
      rec: recMoves,
      sup: supMoves,
      statAttacks,
    });
    const listsFor = (k: "atk" | "spa") => ({
      prio: onlyStart(prioMoves[k]),
      setup: onlyStart(setupList[k]),
      defSetup: onlyStart(defSetup),
      spdSetup: onlyStart(spdSetup),
      spread: onlyStart(spreadMoves),
      multiHit: onlyStart(multiHitMoves),
      rec: onlyStart(recMoves),
      sup: onlyStart(supMoves),
      statAttacks: onlyStart(statAttacks),
    });
    const skipCharge = chargeSkipped(ctx);
    const bodyPressUser = statAttacks.some(([f]) => cfg.variableCalc.get(f) === "userDefense");
    // 물리·특수 공격 역할은 그 분류의 공격 능력치 기준으로 기술·성격을 고른다
    const builds = Object.fromEntries(
      ROLES.map((r) => {
        const st = roleStat(r) ?? offenseStat;
        return [
          r,
          {
            moveset: this.pickMoveset(r, types, st, activeAbilities, startList, listsFor(st), hybrid, skipCharge, form.stats, srcRank),
            nature: this.pickNature(owned.natures, st, r, bodyPressUser && build.focus === "defense", hybrid ? form.stats : undefined),
            final: this.pickMoveset(r, types, st, activeAbilities, finalList, fullLists(st), hybrid, skipCharge, form.stats, srcRank),
          },
        ];
      }),
    ) as Candidate["builds"];
    const moveset = primaryRole
      ? builds[primaryRole].moveset
      : this.pickMoveset(null, types, offenseStat, activeAbilities, startList, listsFor(offenseStat), hybrid, skipCharge, form.stats, srcRank);
    const finalMoveset = primaryRole
      ? builds[primaryRole].final
      : this.pickMoveset(null, types, offenseStat, activeAbilities, finalList, fullLists(offenseStat), hybrid, skipCharge, form.stats, srcRank);
    const abilityWhy =
      isTank(focus)
        ? `${ROLE_NAMES[focus]} 역할: 받는 피해를 줄이는 특성`
        : focus === "support"
          ? "서포터 역할: 보조에 도움이 되는 특성"
          : this.abilityValue(ability.fid, passiveActive ? passiveFid : null, "offense", fids) > 0
            ? "화력·패시브 시너지가 가장 큰 특성"
            : "해금된 특성 중 가장 쓸모 있는 것";

    // ── 방어 상성 (특성·패시브 반영)
    const { defense, notes: defenseNotes, why: defenseWhy } = this.defenseVector(types, activeAbilities);

    // ── 품질: 패시브, 알기술, 개체치, 성격, 럭, 메가
    const w = raw.weights;
    const notes: string[] = [];
    let quality = 0;
    if (passiveActive) quality += w.passiveUnlocked;
    else notes.push(`패시브 ${dex.name(passiveFid)} 미해금`);
    quality += owned.eggMovesUnlocked * w.eggMoveUnlocked;
    const lockedEgg = owned.eggMoves.filter((m) => !m.unlocked);
    if (lockedEgg.length) notes.push(`알기술 미해금: ${lockedEgg.map((m) => m.name).join(", ")}`);
    quality += owned.ivTotal * w.ivPerPoint;
    quality += owned.luck * w.luckPerPoint;
    const nature = primaryRole
      ? builds[primaryRole].nature
      : this.pickNature(owned.natures, offenseStat, null, false, hybrid ? form.stats : undefined);
    if (nature) quality += w.goodNature;
    else notes.push(`추천 성격(${hybrid ? "성급·천진·촐랑·무사태평" : offenseStat === "atk" ? "고집·명랑" : "조심·겁쟁이"}) 미해금`);

    if (hybrid) notes.push("물리·특수 겸용 (두 분류 기술 모두 평가)");
    if (hybridNote) notes.push(hybridNote);
    if (build.focus !== "balanced") notes.push(`${build.focus === "defense" ? "방어" : "공격"} 특화 빌드`);
    if (specialForms.length) {
      quality += 1;
      notes.push(`${specialForms.map((f) => f.name).join("·")} 가능`);
    }

    const roleVals = ROLES.map((r) => w.role[r] * roles[r].score).sort((a, b) => b - a);
    const roleScore = roleVals[0] + 0.25 * roleVals.slice(1).reduce((a, b) => a + b, 0);
    if (drawback < 1) notes.push(`단점 특성 ${ability.name} (다른 특성 미해금)`);
    const value = w.bst * form.bst * drawback + roleScore + quality;

    const startTypes = owned.dex.types;
    const typeChange =
      startTypes.join(",") !== types.join(",")
        ? `${dex.typeNames(owned.dex).join("/")} → ${form.name} ${dex.typeNames(form).join("/")}`
        : null;

    return {
      owned,
      form,
      types,
      specialForms,
      hybrid,
      play,
      playOptions: kind.options,
      ability,
      abilityWhy,
      passive: { fid: passiveFid, name: dex.name(passiveFid), active: passiveActive },
      activeAbilities,
      moves,
      offenseStat,
      roles,
      defense,
      defenseNotes,
      defenseWhy,
      nature,
      primaryRole,
      moveset,
      builds,
      value,
      notes,
      typeChange,
      usage: { category: kind.category, build, secondaryRoles },
      finalMoveset,
      moveSource,
    };
  }

  /**
   * Offense vs defense build from evidence (each item 0-1 × weight). Close scores → balanced.
   * Body Press with a defense setup move counts strongly for defense (raising defense raises its damage).
   */
  private buildFocus(e: {
    offStat: number;
    spe: number;
    setup: MoveEntry[];
    prio: MoveEntry[];
    offenseAbilities: number[];
    bulk: number;
    rec: MoveEntry[];
    healAbs: number[];
    tankAbs: number[];
    defSetup: MoveEntry[];
    disrupt: MoveEntry[];
    statAttacks: MoveEntry[];
  }): Usage["build"] {
    const b = this.cfg.raw.build;
    const name = (k: number) => this.dex.name(k);
    const bodyPress = e.statAttacks.find(([f]) => this.cfg.variableCalc.get(f) === "userDefense");
    const off: [number, number, Reason | null][] = [
      [b.offense.stat, clamp01(e.offStat / b.offenseStatFull), { text: `공격 능력치 ${Math.round(e.offStat)}` }],
      [b.offense.speed, clamp01((e.spe - b.speedFloor) / (b.speedFull - b.speedFloor)), { text: `스피드 ${e.spe}` }],
      [b.offense.setup, e.setup.length ? 1 : 0, e.setup.length ? { text: "공격 랭크업", refs: [e.setup[0][0]] } : null],
      [b.offense.priority, e.prio.length ? 1 : 0, e.prio.length ? { text: "선공기", refs: [e.prio[0][0]] } : null],
      [b.offense.ability, e.offenseAbilities.length ? 1 : 0, e.offenseAbilities.length ? { text: "화력 특성", refs: e.offenseAbilities } : null],
    ];
    const def: [number, number, Reason | null][] = [
      [b.defense.bulk, clamp01(e.bulk / b.bulkFull), { text: `내구 (HP×방어·특방 ${e.bulk})` }],
      [b.defense.recovery, e.rec.length ? 1 : 0, e.rec.length ? { text: "회복기", refs: [e.rec[0][0]] } : null],
      [b.defense.healAbility, e.healAbs.length ? 1 : 0, e.healAbs.length ? { text: "회복 특성", refs: e.healAbs } : null],
      [b.defense.tankAbility, e.tankAbs.length ? 1 : 0, e.tankAbs.length ? { text: "방어 특성", refs: e.tankAbs } : null],
      [b.defense.setup, e.defSetup.length ? 1 : 0, e.defSetup.length ? { text: "방어 랭크업", refs: [e.defSetup[0][0]] } : null],
      [b.defense.disrupt, clamp01(e.disrupt.length / 3), e.disrupt.length ? { text: `방해 기술 ${e.disrupt.length}개`, refs: e.disrupt.slice(0, 3).map(([f]) => f) } : null],
      [b.defense.bodyPress, e.statAttacks.length ? 1 : 0, e.statAttacks.length ? { text: `${e.statAttacks.map(([f]) => name(f)).join("·")} (방어로 싸우는 공격기)` } : null],
      [b.defense.bodyPressSetup, bodyPress && e.defSetup.length ? 1 : 0, null],
    ];
    const sum = (l: [number, number, Reason | null][]) => l.reduce((a, [w, v]) => a + w * v, 0);
    const offense = sum(off);
    const defense = sum(def);
    const focus: BuildFocus =
      defense - offense > b.balancedMargin ? "defense" : offense - defense > b.balancedMargin ? "offense" : "balanced";
    const pick = focus === "defense" ? def : off;
    const reasons = pick.filter(([w, v, r]) => r && w * v > 0).map(([, , r]) => r!);
    return { focus, scores: { offense, defense }, reasons };
  }

  /** 특성 선택용 점수: 화력 특성, 패시브와의 시너지, 방어 효과, 서포트 */
  private abilityValue(fid: number, passive: number | null, focus: AbilityFocus, moves?: Set<number>): number {
    const { cfg } = this;
    // Heavy Metal powers Heavy Slam / Heat Crash; Light Metal weakens them (the user wants to be heavy)
    if (moves && [...cfg.weightMoves].some((m) => moves.has(m))) {
      const wm = cfg.weightMultiplier.get(fid);
      if (wm != null) return (wm > 1 ? 3 : -3) + (passive != null ? this.synergy([fid, passive]).bonus : 0);
    }
    let s = (cfg.offenseAbilities.get(fid) ?? 0) * (focus === "offense" ? 1 : 0.3);
    const drawback = cfg.drawbackAbilities.get(fid);
    if (drawback != null) s -= 10 * (1 - drawback);
    if (cfg.abilityEffects.has(fid)) s += isTank(focus) ? 4 : 1;
    if (focus === "physTank" && cfg.physTankAbilities.has(fid)) s += 4;
    if (focus === "specTank" && cfg.specTankAbilities.has(fid)) s += 4;
    if (isTank(focus) && cfg.healAbilities.has(fid)) s += 4;
    if (cfg.supportAbilities.has(fid)) s += focus === "support" ? 4 : 1;
    if (passive != null) s += this.synergy([fid, passive]).bonus;
    if (passive === fid) s -= 5; // 패시브와 같은 특성은 의미 없음
    return s;
  }

  /** 특성 조합 시너지 (설정 파일의 조합 + Dex 날씨 태그) */
  synergy(abilities: number[]): { bonus: number; labels: Reason[] } {
    const { cfg, dex } = this;
    const set = new Set(abilities);
    let bonus = 0;
    const labels: Reason[] = [];
    for (const a of set) {
      const v = cfg.offenseAbilities.get(a);
      if (v) {
        bonus += v * 0.5;
        labels.push({ text: "", refs: [a] });
      }
    }
    for (const p of cfg.synergyPairs) {
      if (set.has(p.abilities[0]) && set.has(p.abilities[1])) {
        bonus += p.bonus;
        labels.push({ text: p.label });
      }
    }
    const tags = new Set(abilities.flatMap((a) => dex.abilityTags(a)));
    const weather: [number, number, string][] = [
      [TAG.RAIN_SETTER, TAG.RAIN_SYNERGY, "비"],
      [TAG.SAND_SETTER, TAG.SAND_SYNERGY, "모래"],
      [TAG.SUN_SETTER, TAG.SUN_SYNERGY, "햇빛"],
    ];
    for (const [setter, user, label] of weather) {
      if (tags.has(setter) && tags.has(user) && !labels.some((l) => l.text.includes(label))) {
        bonus += 3;
        labels.push({ text: `${label} 날씨 자급` });
      }
    }
    return { bonus, labels };
  }

  /**
   * 공격 타입별로 받는 배율 (특성 반영).
   * why[t] 는 특성 때문에 배율이 바뀐 이유 (예: "필터: 약점 데미지 0.75배"), 바뀌지 않았으면 빈 문자열
   */
  defenseVector(types: number[], abilities: number[]): { defense: number[]; notes: string[]; why: string[] } {
    const { cfg, dex, chart } = this;
    const nTypes = dex.data.ranges.type[1];
    const notes: string[] = [];
    const immuneTag: [number, string][] = [
      [TAG.ELECTRIC_IMMUNE, "전기"],
      [TAG.FIRE_IMMUNE, "불꽃"],
      [TAG.GROUND_IMMUNE, "땅"],
      [TAG.WATER_IMMUNE, "물"],
    ];
    const tagImmune = new Map<number, number>(); // 타입 → 무효로 만드는 특성
    for (const a of abilities) {
      const tags = dex.abilityTags(a);
      for (const [tag, typeName] of immuneTag) if (tags.includes(tag)) tagImmune.set(dex.fid("type", typeName), a);
      const e = cfg.abilityEffects.get(a);
      if (e) notes.push(...e.notes.map((n) => `${dex.name(a)}: ${n}`));
    }
    const defense: number[] = [];
    const why: string[] = [];
    for (let t = 0; t < nTypes; t++) {
      let m = typeMultiplier(chart, t, types);
      const base = m;
      const reasons: string[] = [];
      for (const a of abilities) {
        const e = cfg.abilityEffects.get(a);
        if (!e) continue;
        const mm = e.multiplier.get(t);
        if (mm != null) {
          m *= mm;
          reasons.push(`${dex.name(a)}: ${dex.name(t)} ${mm === 0 ? "무효" : `${mm}배`}`);
        }
        if (e.superEffective && base > 1) {
          m *= e.superEffective;
          reasons.push(`${dex.name(a)}: 약점 데미지 ${e.superEffective}배`);
        }
        if (e.onlySuperEffective && base <= 1) {
          m = 0;
          reasons.push(`${dex.name(a)}: 약점이 아닌 공격 무효`);
        }
      }
      const immuneBy = tagImmune.get(t);
      if (immuneBy != null && m !== 0) {
        m = 0;
        reasons.push(`${dex.name(immuneBy)}: ${dex.name(t)} 무효`);
      }
      defense.push(m);
      why.push(reasons.length ? reasons.join(", ") : "");
    }
    return { defense, notes, why };
  }

  /**
   * 해금된 성격 중 역할에 맞는 것. 안 쓰는 공격 능력치를 깎는 성격만 본다.
   * 선공형·서포터는 스피드, 스위퍼·다대다는 화력, 물리막이는 방어, 특수막이는 특방을 먼저 찾는다.
   */
  private pickNature(
    natures: number[],
    offenseStat: "atk" | "spa",
    role: Role | null,
    /** Defensive build whose attack is Body Press: raise defense */
    bodyPress = false,
    /** Hybrid form's stats: it uses both attack stats, so lower the weaker defense instead */
    hybridStats?: readonly number[],
  ): { index: number; name: string; why: string } | null {
    const bulkSide = bodyPress || role !== "specTank" ? "def" : "spd";
    const main = offenseStat === "atk" ? STAT_INDEX.atk : STAT_INDEX.spa;
    const offDump = offenseStat === "atk" ? STAT_INDEX.spa : STAT_INDEX.atk;
    // Tanks keep their bulk, so a hybrid tank still lowers the unused-most attack stat
    const defDumps =
      hybridStats && !isTank(role)
        ? hybridStats[STAT_INDEX.def] <= hybridStats[STAT_INDEX.spd]
          ? [STAT_INDEX.def, STAT_INDEX.spd]
          : [STAT_INDEX.spd, STAT_INDEX.def]
        : [];
    const dumps = [...defDumps, offDump];
    const bulk = STAT_INDEX[bulkSide];
    const order =
      isFast(role) || role === "support"
        ? [STAT_INDEX.spe, main]
        : isTank(role)
          ? [bulk, main, STAT_INDEX.spe]
          : [main, STAT_INDEX.spe];
    const label: Record<number, string> = {
      [STAT_INDEX.atk]: "공격",
      [STAT_INDEX.def]: "방어",
      [STAT_INDEX.spa]: "특공",
      [STAT_INDEX.spd]: "특방",
      [STAT_INDEX.spe]: "스피드",
    };
    for (const dump of dumps) {
      for (const up of order) {
        if (up === dump) continue;
        const n = natures.find((x) => {
          const e = NATURE_EFFECT[x];
          return e && e[0] === up && e[1] === dump;
        });
        if (n != null) {
          const fallback = up === order[0] && dump === dumps[0] ? "" : " (더 나은 성격 미해금)";
          const why = `${label[up]}↑ ${label[dump]}↓${fallback}${bodyPress && up === bulk ? " (바디프레스)" : ""}`;
          return { index: n, name: NATURE_NAMES[n], why };
        }
      }
    }
    return null;
  }

  /**
   * 주 역할에 맞춘 기술 4개.
   * 공격기는 위력 × 명중 × 자속(1.5) × 주 공격 분류(아니면 0.6)로 줄 세우고, 반동·자기 능력치 하락은 조금 깎는다.
   */
  private pickMoveset(
    role: Role | null,
    types: number[],
    offenseStat: "atk" | "spa",
    abilities: number[],
    moveList: MoveEntry[],
    lists: {
      prio: MoveEntry[];
      setup: MoveEntry[];
      defSetup: MoveEntry[];
      spdSetup: MoveEntry[];
      spread: MoveEntry[];
      multiHit: MoveEntry[];
      rec: MoveEntry[];
      sup: MoveEntry[];
      /** Body Press / Foul Play */
      statAttacks: MoveEntry[];
    },
    /** 물리·특수 겸용이면 다른 분류 공격기도 거의 같게 친다 (아니면 moveList 에 주 분류 공격기만 들어온다) */
    hybrid = false,
    /** Charging moves this Pokemon's own weather fires in one turn (not excluded) */
    skipCharge: Set<number> = new Set(),
    stats?: readonly number[],
    /** How easy a move is to have: 0 egg move, 1 level-up / evolution, 2 Memory Mushroom, 3 TM (never a default pick) */
    srcRank: (fid: number) => number = () => 0,
  ): MovePick[] {
    const { cfg, dex } = this;
    const mainCat = offenseStat === "atk" ? 0 : 1;
    const noRecoil = abilities.some((a) => cfg.recoilImmuneAbilities.has(a));
    const skillLink = abilities.includes(dex.fid("ability", "스킬링크"));
    // Average hits of a multi-hit move (Triple Axel / Triple Kick: 1x + 2x + 3x power, each hit can miss)
    const hits = (fid: number, m: MoveInfo) =>
      m.tags.includes(TAG.HIT_2) ? 2
        : m.tags.includes(TAG.HIT_3) ? (ESCALATING_HITS.has(dex.name(fid)) ? (skillLink ? 6 : 5) : 3)
          : m.tags.includes(TAG.HIT_2_5) ? (skillLink ? 5 : 3)
            : m.tags.includes(TAG.HIT_10) ? (skillLink ? 10 : 6) : 1;
    // Config exclusions plus every two-turn charging move (Sky Attack, Skull Bash, Bounce...)
    const ok = (fid: number) =>
      skipCharge.has(fid) || (!cfg.movesetExclude.has(fid) && !this.dex.move(fid)?.tags.includes(TAG.CHARGING));
    const value = (m: MoveInfo, fid: number) => {
      if (m.cat === 2 || m.power <= 0 || m.tags.includes(OHKO_TAG)) return 0;
      let v = m.power * hits(fid, m) * (m.acc > 0 ? m.acc / 100 : 1) * (types.includes(m.type) ? 1.5 : 1) * (m.cat === mainCat ? 1 : hybrid ? 0.9 : 0.6);
      if (!noRecoil && isRecoil(m)) v *= 0.85;
      if (m.procs.some(([c, e, st]) => st < 0 && e <= SELF_STAT_MAX && (c === -1 || c >= 100))) v *= 0.85;
      return v;
    };
    const attacks = moveList
      .filter(([fid]) => ok(fid))
      .map(([fid, m]) => ({ fid, m, v: value(m, fid) }))
      .filter((x) => x.v > 0)
      .sort((a, b) => b.v - a.v);
    const vOf = new Map(attacks.map((a) => [a.fid, a.v]));
    /** Type a move really has for this Pokemon (skins and the like) */
    const typeOf = (fid: number) => attacks.find((a) => a.fid === fid)?.m.type ?? dex.move(fid)?.type;
    const byValue = (l: MoveEntry[]) => l.filter(([fid]) => ok(fid)).sort((a, b) => value(b[1], b[0]) - value(a[1], a[0]));
    const isStatAttack = (fid: number) => lists.statAttacks.some(([f]) => f === fid);
    const TM = 3;

    const picks: MovePick[] = [];
    const used = new Set<number>();
    const covered = new Set<number>();
    /** Same-kind list a pick came from (priority / spread / multi-hit): its alternatives come from that list */
    const slotList = new Map<number, number[]>();
    /** TMs better than a pick that could not be the pick: offered first as its alternatives */
    const skippedTm = new Map<number, number[]>();
    // cover=false: 선공기는 타입을 "채운" 것으로 치지 않는다 (주력 자속기를 따로 넣기 위해)
    // Body Purge lowers weight: never with Heavy Slam / Heat Crash
    const clash = (fid: number) =>
      (fid === cfg.bodyPurge && [...used].some((u) => cfg.weightMoves.has(u))) ||
      (cfg.weightMoves.has(fid) && used.has(cfg.bodyPurge));
    // One setup move per moveset (Nasty Plot or Dragon Dance, not both): the others are offered as alternatives
    const setupFids = new Set([...lists.setup, ...lists.defSetup, ...lists.spdSetup].map(([f]) => f));
    const secondSetup = (fid: number) => setupFids.has(fid) && [...used].some((u) => setupFids.has(u));
    const free = (fid: number) => ok(fid) && !used.has(fid) && !clash(fid) && !secondSetup(fid);
    /**
     * The pick among candidates (best first). Never a TM (found only if the shop sells it): those become alternatives.
     * Among attacks within 75% of the best one, the easiest to have wins (egg move > level-up > Memory Mushroom).
     */
    let lastSkipped: number[] = [];
    const choose = (cands: number[]): number | undefined => {
      const c = cands.filter(free);
      const own = c.filter((f) => srcRank(f) < TM);
      if (!own.length) {
        lastSkipped = [];
        return undefined;
      }
      const top = vOf.get(own[0]);
      const pool = top ? own.filter((f) => (vOf.get(f) ?? 0) >= top * 0.75) : own.slice(0, 1);
      const pick = pool.reduce((b, f) => (srcRank(f) < srcRank(b) ? f : b));
      lastSkipped = c.slice(0, c.indexOf(pick)).filter((f) => srcRank(f) >= TM);
      return pick;
    };
    const add = (fid: number | undefined, why: string, cover = true, from?: MoveEntry[]) => {
      const skipped = lastSkipped;
      lastSkipped = [];
      if (fid == null || picks.length >= 4 || used.has(fid) || clash(fid) || secondSetup(fid)) return;
      used.add(fid);
      const m = dex.move(fid);
      if (cover && m && m.cat !== 2) covered.add(typeOf(fid)!);
      if (from) slotList.set(fid, from.map(([f]) => f));
      if (skipped.length) skippedTm.set(fid, skipped);
      picks.push({ fid, why });
    };
    const first = (l: MoveEntry[]) => choose(l.map(([f]) => f));
    // Body Press (defense) / Foul Play (target's attack) as a defensive build's attack, best first
    const statAttack = () => {
      const def = stats?.[2] ?? 0;
      const best = [...lists.statAttacks].sort(
        ([a], [b]) => Number(cfg.variableCalc.get(b) === "userDefense") - Number(cfg.variableCalc.get(a) === "userDefense"),
      );
      const f = first(best);
      if (f == null) return;
      const press = cfg.variableCalc.get(f) === "userDefense";
      add(f, press ? `방어로 공격 (방어 ${def})` : "상대 공격으로 공격");
    };
    /** Pick of the best type among allowed types (the type is the one of the best move the Pokemon can have) */
    const bestOfType = (typeOk: (t: number) => boolean, min = 0) => {
      const own = attacks.find((a) => typeOk(a.m.type) && a.v >= min && free(a.fid) && srcRank(a.fid) < TM);
      if (!own) return undefined;
      return choose(attacks.filter((a) => a.m.type === own.m.type && a.v >= min).map((a) => a.fid));
    };
    const stab = () => add(bestOfType((t) => types.includes(t) && !covered.has(t)), "자속 주력기");
    // 견제기는 가장 센 공격기의 절반 이상 위력일 때만 (할퀴기 같은 약한 기술로 칸을 채우지 않는다)
    const minCoverage = (attacks.find((a) => srcRank(a.fid) < TM)?.v ?? 0) * 0.5;
    const coverage = () => {
      const f = bestOfType((t) => !covered.has(t), minCoverage);
      const t = f != null ? typeOf(f) : undefined;
      if (f != null && t != null) add(f, types.includes(t) ? "자속 주력기" : `${dex.name(t)} 타입 견제`);
    };
    // Seismic Toss / Night Shade (damage = level): only for a tank / support that has no other attack yet
    const fixedFiller = () => {
      const hasAttack = picks.some((p) => vOf.has(p.fid) || isStatAttack(p.fid));
      if (!hasAttack) add(first(moveList.filter(([f]) => cfg.variableCalc.get(f) === "fixedLevel")), "고정 피해 (레벨만큼)");
    };
    const prio = byValue(lists.prio);
    const spread = byValue(lists.spread);
    const multiHit = byValue(lists.multiHit);

    // Role moves, then STAB moves and setup, then other types
    switch (role) {
      case "fastPhys":
      case "fastSpec":
        add(first(prio), "자속 선공기", false, prio);
        stab();
        stab();
        add(first(lists.setup), "랭크업");
        coverage();
        break;
      case "sweeperPhys":
      case "sweeperSpec":
        add(first(lists.setup), "랭크업");
        stab();
        stab();
        coverage();
        add(first(prio), "선공기", false, prio);
        break;
      case "spread":
        add(first(spread), "광역기 (더블배틀)", true, spread);
        stab();
        stab();
        coverage();
        break;
      case "boss":
        add(first(multiHit), "연속기 (보스 실드)", true, multiHit);
        stab();
        stab();
        coverage();
        break;
      case "physTank":
      case "specTank":
        add(first(lists.rec), "회복기");
        add(first(role === "physTank" ? lists.defSetup : lists.spdSetup), role === "physTank" ? "방어 랭크업" : "특방 랭크업");
        statAttack();
        stab();
        fixedFiller();
        add(first(lists.sup), "보조기");
        break;
      case "support":
        add(first(lists.sup), "보조기");
        add(first(lists.sup), "보조기");
        add(first(lists.rec), "회복기");
        stab();
        fixedFiller();
        break;
    }
    // 남은 칸: 자속기 → 견제기 → 랭크업 → 회복·보조기 → 아무 공격기
    while (picks.length < 4) {
      const before = picks.length;
      stab();
      if (picks.length === before) coverage();
      if (picks.length === before) add(first(lists.setup), "랭크업");
      if (picks.length === before) add(first(lists.rec), "회복기");
      if (picks.length === before) add(first(lists.sup), "보조기");
      if (picks.length === before) add(choose(attacks.map((a) => a.fid)), "공격기");
      if (picks.length === before) add(choose(moveList.map(([f]) => f)), "남은 시작 기술");
      if (picks.length === before) break;
    }
    // Alternatives per slot (up to 3, each offered once): TMs that beat the pick, then moves of the same kind —
    // attacks of the same type (any attack of the category within 80% if none), other priority / spread /
    // multi-hit moves, or other setup / recovery / support moves.
    const offered = new Set(used);
    const kinds = [lists.setup, lists.defSetup, lists.spdSetup, lists.rec, lists.sup, lists.statAttacks];
    const open = (f: number) => !offered.has(f) && ok(f) && !clash(f);
    for (const p of picks) {
      const m = dex.move(p.fid);
      let pool: number[] = [];
      const from = slotList.get(p.fid);
      if (from) pool = from;
      else if (m && m.cat !== 2 && !isStatAttack(p.fid)) {
        const v = vOf.get(p.fid) ?? 0;
        const t = typeOf(p.fid);
        const cat = attacks.find((a) => a.fid === p.fid)?.m.cat ?? m.cat;
        pool = attacks.filter((a) => a.m.type === t && a.v >= v * 0.5).map((a) => a.fid);
        if (!pool.some(open)) pool = attacks.filter((a) => a.v >= v * 0.8 && a.m.cat === cat).map((a) => a.fid);
      } else {
        pool = (kinds.find((l) => l.some(([f]) => f === p.fid)) ?? []).map(([f]) => f);
      }
      const alts = [...new Set([...(skippedTm.get(p.fid) ?? []), ...pool])].filter(open).slice(0, 3);
      alts.forEach((f) => offered.add(f));
      if (alts.length) p.alts = alts;
    }
    return picks;
  }
}
