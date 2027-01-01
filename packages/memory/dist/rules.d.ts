import type { Memory, MemoryPolicy, SaidBy, Statement, Strength } from './types.js';
export declare const WAITING_EXPIRY_DAYS = 90;
export declare const leastTrusted: (a: SaidBy, b: SaidBy) => SaidBy;
export declare function strengthOf(statements: readonly Statement[]): Strength;
export declare function sensitiveHeld(m: Pick<Memory, 'sensitive'>, asked: boolean, policy: MemoryPolicy): boolean;
/** Where a new or newly supported claim goes. `held` keeps it waiting whatever its strength. */
export declare function statusFor(strength: Strength, how: 'said' | 'inferred', held: boolean, policy: MemoryPolicy): 'active' | 'waiting';
/** Whether a waiting memory may be used outside the conversation it came from. */
export declare function usableWhileWaiting(m: Memory, policy: MemoryPolicy, now: Date): boolean;
