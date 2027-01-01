/** The JSON in a model's answer, which may come fenced or with words around it. */
export function parseJsonAnswer(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        const from = text.indexOf('{');
        const to = text.lastIndexOf('}');
        if (from < 0 || to <= from)
            throw new Error('the model did not answer with JSON');
        return JSON.parse(text.slice(from, to + 1));
    }
}
