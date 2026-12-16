export const GENERATOR_TEMPLATES = ['step.list_documents', 'step.judge_batch', 'step.write_report', 'decision.file_move', 'decision.mail_send', 'decision.mail_organise', 'decision.mail_junk_move', 'decision.mail_restore', 'wiring.features'];
/** Every use in the design of a part whose template this generator does not have (the validator has checked the descriptions). */
export function missingTemplates(design, catalogue) {
    const issues = [];
    const check = (id, use, operation, path) => {
        const part = catalogue.parts.find((p) => p.id === id.split('@')[0]);
        const entry = part?.codegen?.find((c) => c.use === use && (operation === undefined || c.operation === operation));
        if (entry && !GENERATOR_TEMPLATES.includes(entry.template))
            issues.push({ path, message: `the part description names the code template "${entry.template}", which this generator does not have (it has: ${GENERATOR_TEMPLATES.join(', ')})` });
    };
    for (const [name, dec] of Object.entries(design.decisions ?? {}))
        check(dec.part, 'decision', undefined, `decisions.${name}.part`);
    for (const [name, action] of Object.entries(design.actions)) {
        action.flow.nodes.forEach((n, i) => {
            if (n.type === 'registered_node')
                check(n.node_id, 'step', String(n.config?.operation ?? ''), `actions.${name}.flow.nodes[${i}].node_id`);
        });
    }
    return issues;
}
