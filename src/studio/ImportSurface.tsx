// Import: put limits in front of an agent that already exists. The limits come from `bah gateway`, a local program: this page says what it
// does in plain words and gives a policy to start from; the audit reader (#audit) shows what the agent did. Nothing here runs the agent.
const POLICY = `{
  "default": "ask",
  "tools": { "read_file": "allow", "run_shell": "deny" },
  "capUsd": 2,
  "maxCalls": 50
}`

export function ImportSurface() {
  return (
    <section aria-label="Import">
      <p className="eyebrow">Import</p>
      <h1>Put limits in front of an agent you already use</h1>
      <p className="lead">The agent keeps working the way it does now. Every tool it asks to use goes past a gate first, which allows it, asks you, or says no, and keeps a record.</p>
      <ol>
        <li><strong>Write down the limits.</strong> Which tools it may use freely, which need your yes, which are never allowed, and the most it may spend.</li>
        <li><strong>Start the gate</strong> on your own computer with <code>bah gateway</code>, and point your agent at it.</li>
        <li><strong>See what happened.</strong> Open the record here: every call, what was decided and why.</li>
      </ol>
      <p><a className="btn" href="#audit">Open an audit file</a></p>
      <details>
        <summary>A policy to start from</summary>
        <pre tabIndex={0} aria-label="Example policy">{POLICY}</pre>
        <p className="ds-muted">&ldquo;ask&rdquo; stops and asks you each time; a tool you name is allowed or denied outright. The spending limit counts what each allowed call is assumed to cost, because a tool call does not say.</p>
      </details>
      <details>
        <summary>How to start the gate (technical)</summary>
        <p>For an agent that uses MCP tools, put the gate in front of the tool server:</p>
        <pre tabIndex={0} aria-label="Command for a tool server">bah gateway mcp --policy policy.json --audit audit.jsonl -- &lt;the tool server command&gt;</pre>
        <p>For any other agent, start the gate and send each tool call to it before running it:</p>
        <pre tabIndex={0} aria-label="Command for an HTTP agent">bah gateway --policy policy.json --audit audit.jsonl</pre>
        <p className="ds-muted">The gate only governs the calls that go through it. <code>bah</code> is the local program of this project; it is not yet a download, so this step needs a copy built from the repository.</p>
      </details>
    </section>
  )
}
