export function plainSummary(m) {
    const canDo = m.actions.map((a) => (a.description ? `${a.name}: ${a.description}` : a.name));
    const asksFirst = m.actions.filter((a) => a.decision).map((a) => `${a.name}: it shows what it would change and waits for your yes or no${a.stop ? ` (it stops at "${a.stop}")` : ''}`);
    const reads = m.folders.map((f) => `${f.name}${f.extensions.length ? ` (${f.extensions.join(', ')} files)` : ''}${f.maxFiles ? `, up to ${f.maxFiles} files` : ''}`);
    const sends = m.model ? [`the text of the documents it reads goes to the model provider you choose (${m.model.backends.join(', ')}), with your own key`] : ['nothing: it does not call a model'];
    const never = ['change a file without showing you first and asking'];
    if (m.model?.capSetting)
        never.push('spend more than the cap you set');
    return { canDo, asksFirst, reads, sends, never };
}
