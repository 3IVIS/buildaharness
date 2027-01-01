import Anthropic from '@anthropic-ai/sdk';
import type { Model } from './types.js';
export declare function anthropic(o: {
    model: string;
    /** Defaults to the SDK's own resolution: ANTHROPIC_API_KEY or a signed-in profile. */
    client?: Anthropic;
    maxTokens?: number;
    /** Anything else for the request, such as `thinking` or `output_config.effort`. */
    params?: Partial<Anthropic.MessageCreateParamsNonStreaming>;
    onUsage?: (usage: Anthropic.Usage) => void;
}): Model;
