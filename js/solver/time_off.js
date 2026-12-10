import { popcount32 } from "./bitmask.js";

export const AVAILABLE = 0;
export const CONDITIONAL = 1;
export const UNAVAILABLE = 2;

function stateOf(value) {
  if (value === 2 || value === "2" || value === "blocked" || value === "unavailable") return UNAVAILABLE;
  if (value === 1 || value === "1" || value === "preferred" || value === "conditional") return CONDITIONAL;
  return AVAILABLE;
}

export function timeOffState(raw, day, period) {
  const value = Array.isArray(raw) ? raw[day]?.[period - 1] : raw?.[`${day}_${period}`];
  return stateOf(value);
}

export function timeOffMasks(entities, days, periods) {
  const available = new Uint32Array(entities.length * days).fill(periods >= 32 ? 0xffffffff : ((1 << periods) - 1) >>> 0);
  const conditional = new Uint32Array(entities.length * days);
  let hasUnavailable = false;
  for (const [index, entity] of entities.entries()) {
    if (!entity.timeOff) continue;
    for (let day = 0; day < days; day++) {
      const key = index * days + day;
      for (let period = 1; period <= periods; period++) {
        const state = timeOffState(entity.timeOff, day, period);
        const bit = 1 << (period - 1);
        if (state === UNAVAILABLE) {
          available[key] &= ~bit;
          hasUnavailable = true;
        } else if (state === CONDITIONAL) conditional[key] |= bit;
      }
    }
  }
  return { available, conditional, hasUnavailable };
}

function blockMask(period, span) {
  return ((1 << span) - 1) << period;
}

export function unavailableInBlock(mask, period, span) {
  return (blockMask(period, span) & ~mask) !== 0;
}

export function conditionalPeriods(mask, period, span) {
  return popcount32(mask & blockMask(period, span));
}
