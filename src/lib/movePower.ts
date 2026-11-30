// Display text for moves whose real power differs from the data (variableCalcMoves in classic.json).
import classic from "../config/classic.json";

const KINDS = classic.variableCalcMoves as Record<string, string>;
const TARGET_HP_MAX = classic.variableCalc.targetHpMaxPower as Record<string, number>;

export interface PowerText {
  /** Power shown in place of the data value, e.g. "1~120" */
  range: string;
  /** What the power depends on */
  note: string;
}

/** Power range and reason for a variable-power move by its Korean name, or null for a normal move */
export function variablePower(name: string, power: number): PowerText | null {
  if (name === "화풀이") return { range: "1~102", note: "친밀도가 낮을수록 강함 (최대 친밀도면 1)" };
  switch (KINDS[name]) {
    case "hpScaled":
      return { range: `1~${power}`, note: "내 남은 HP에 비례" };
    case "targetHpScaled":
      return { range: `1~${TARGET_HP_MAX[name] ?? "?"}`, note: "상대 남은 HP에 비례" };
    case "lowHpStronger":
      return { range: "20~200", note: "내 남은 HP가 적을수록 강함" };
    case "friendship":
      return { range: "1~102", note: "친밀도에 비례" };
    case "fixedLevel":
      return { range: "레벨", note: "내 레벨만큼 고정 피해" };
    case "targetWeight":
      return { range: "20~120", note: "상대 무게가 무거울수록 강함" };
    case "weightCompare":
      return { range: "40~120", note: "내 무게가 상대보다 무거울수록 강함" };
    case "slowerStronger":
      return { range: "1~150", note: "내가 상대보다 느릴수록 강함" };
    case "fasterStronger":
      return { range: "40~150", note: "내가 상대보다 빠를수록 강함" };
    case "statStages":
      return { range: "20~", note: "올라간 랭크 1단계마다 +20" };
    default:
      return null;
  }
}
