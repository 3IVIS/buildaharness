import { Prompt } from './contract';
export declare const slotMarker: (slot: string) => string;
/**
 * Puts each fragment where its slot is marked and removes the markers of empty slots, so that with no fragments the
 * text is the prompt's own, byte for byte. Fragment text is not searched for further markers.
 */
export declare function renderPrompt(prompt: Prompt, fragments?: Record<string, string>): string;
