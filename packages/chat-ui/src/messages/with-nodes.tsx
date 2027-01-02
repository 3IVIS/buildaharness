import { Fragment, type ReactNode } from 'react'

/**
 * A sentence with elements inside it: the translator places `{name}` where its language wants it, and `t` leaves a
 * placeholder it has no value for, so `withNodes(t('open'), { name: <code>…</code> })` puts the element there.
 */
export function withNodes(text: string, nodes: Record<string, ReactNode>): ReactNode {
  // Odd positions are the captured placeholder names.
  return text.split(/\{(\w+)\}/g).map((part, i) => <Fragment key={i}>{i % 2 === 0 ? part : (nodes[part] ?? `{${part}}`)}</Fragment>)
}
