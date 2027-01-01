import type { Model } from './types.js';
export declare function openaiCompatible(o: {
    baseUrl: string;
    model: string;
    apiKey?: string;
    fetch?: typeof fetch;
}): Model;
