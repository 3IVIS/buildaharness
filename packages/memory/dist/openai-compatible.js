// A model over the OpenAI-style chat completions API, for providers and local servers that speak it. Runs in a browser.
import { parseJsonAnswer } from './json-answer.js';
export function openaiCompatible(o) {
    const send = o.fetch ?? globalThis.fetch;
    return {
        async complete(system, input, schema) {
            const response = await send(`${o.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...(o.apiKey && { authorization: `Bearer ${o.apiKey}` }) },
                body: JSON.stringify({
                    model: o.model,
                    messages: [
                        // The shape is also in the words, for servers that ignore response_format.
                        { role: 'system', content: `${system}\nAnswer with JSON only, matching this schema: ${JSON.stringify(schema)}` },
                        { role: 'user', content: input },
                    ],
                    response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } },
                }),
            });
            if (!response.ok)
                throw new Error(`model request failed: ${response.status}`);
            const body = (await response.json());
            const choice = body.choices?.[0];
            if (!choice?.message?.content || choice.finish_reason === 'length')
                throw new Error('the model gave no complete answer');
            return parseJsonAnswer(choice.message.content);
        },
    };
}
