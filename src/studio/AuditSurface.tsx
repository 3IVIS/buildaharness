/**
 * Read a gateway audit file: every tool call an existing agent asked about, what the policy said, what was decided and why. The file is
 * read in this tab from your disk and goes nowhere.
 */
import { useState } from 'react'
import { parseAudit, type AuditSummary } from './audit'

export function AuditSurface() {
  const [summary, setSummary] = useState<AuditSummary | undefined>()
  const [name, setName] = useState('')
  const open = (file: File): void => {
    setName(file.name)
    void file.text().then((text) => setSummary(parseAudit(text)))
  }
  return (
    <section className="run" aria-label="Gateway audit">
      <h1>Gateway audit</h1>
      <p className="run-note">Open the file <code>bah gateway --audit</code> wrote (one JSON line per tool call). It is read in this tab and goes nowhere. The audit shows the calls that went through the gateway; it cannot show what an agent did some other way.</p>
      <label>Open an audit file <input type="file" accept=".jsonl,.json,.txt" aria-label="Open an audit file" onChange={(e) => { const f = e.target.files?.[0]; if (f) open(f); e.target.value = '' }} /></label>
      {summary && (
        <>
          <section aria-label="Totals">
            <h2>{name}</h2>
            <p>{summary.rows.length} calls: {summary.allowed} allowed, {summary.denied} denied. Of {summary.asked} the policy left to a person, {summary.approved} were approved.{summary.skipped > 0 ? ` ${summary.skipped} lines were not audit entries and were left out.` : ''}</p>
          </section>
          <section aria-label="By tool">
            <h2>By tool</h2>
            <table>
              <thead><tr><th>Tool</th><th>Calls</th><th>Allowed</th><th>Denied</th></tr></thead>
              <tbody>{summary.byTool.map((t) => <tr key={t.tool}><td>{t.tool}</td><td>{t.calls}</td><td>{t.allowed}</td><td>{t.denied}</td></tr>)}</tbody>
            </table>
          </section>
          <section aria-label="Every call">
            <h2>Every call</h2>
            <ol>{summary.rows.map((r) => <li key={r.id} className={r.decision === 'deny' ? 'run-warn' : undefined}>{r.at.replace('T', ' ').slice(0, 19)} {r.agent} → {r.tool}: {r.decision} ({r.reason}). <small>{r.input}</small></li>)}</ol>
          </section>
        </>
      )}
    </section>
  )
}
