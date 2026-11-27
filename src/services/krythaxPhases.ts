// Encounter-local modifiers; other encounters have no registered state.
export const KRYTHAX = { armoredMs: 30000, burrowedMs: 10000, exposedMs: 15000, tremorMs: 2000, armor: 0.5, exposed: 1.25, furyAttack: 0.10, furyTremor: 0.15, tremorDamage: 0.65, emergenceDamage: 0.8, exposedAttack: 0.7 };
export type KrythaxPhase = "armored" | "burrowed" | "exposed";
export type KrythaxState = { phase: KrythaxPhase; endsAt: number; nextTremor: number; fury: number };
const states = new WeakMap<object, KrythaxState>();
export function krythaxState(enemy: object) { return states.get(enemy); }
export function startKrythax(enemy: object, now: number) { const state: KrythaxState = {phase:"armored", endsAt:now+KRYTHAX.armoredMs, nextTremor:0, fury:0}; states.set(enemy,state); return state; }
export function phaseDamage(enemy: object, amount: number) { const s=states.get(enemy); return s ? Math.max(0,Math.floor(amount*(s.phase==="armored"?KRYTHAX.armor:s.phase==="exposed"?KRYTHAX.exposed:0))) : amount; }
export function isBurrowed(enemy: object) { return states.get(enemy)?.phase === "burrowed"; }
