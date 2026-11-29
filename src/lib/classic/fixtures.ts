// Test fixture: a starter judged as a species (everything unlocked), independent of any save.
import type { Dex, DexSpecies } from "../dex";
import type { OwnedStarter } from "../starters";

/** A starter with every ability, passive, egg move and nature unlocked (31 IVs): judges the species, not a save */
export function fullyUnlocked(dex: Dex, s: DexSpecies): OwnedStarter {
  const ab = (fid: number | null) => (fid == null ? null : { name: dex.name(fid), unlocked: true });
  const family = dex.family(s.family);
  return {
    speciesId: s.id,
    dex: s,
    name: s.name,
    types: dex.typeNames(s),
    gen: s.gen,
    baseCost: s.cost,
    costReductions: 0,
    cost: s.cost,
    abilities: { a1: ab(s.abilities.a1)!, a2: ab(s.abilities.a2), hidden: ab(s.abilities.ha) },
    passive: { name: dex.name(s.abilities.passive), unlocked: true, enabled: true },
    eggMoves: s.eggMoves.map((fid, i) => ({ fid, name: dex.name(fid), rare: i === 3, unlocked: true })),
    eggMovesUnlocked: 4,
    luck: 0,
    shinyTiers: 0,
    ivs: [31, 31, 31, 31, 31, 31],
    ivTotal: 186,
    natures: Array.from({ length: 25 }, (_, i) => i),
    candy: 0,
    friendship: 0,
    classicWins: 0,
    ribbons: 0n,
    family,
    maxBst: Math.max(...family.map((f) => f.bst)),
    formStatus: Object.fromEntries(family.map((f) => [f.idx, "caught" as const])),
  };
}
