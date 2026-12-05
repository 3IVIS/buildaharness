// A tool_invoke or subgraph node's output_map is written {field of the result: state key}, as the schema says and as the
// exports read it.

const without = (text: string, prefixes: string[]): string => {
  const prefix = prefixes.find((p) => text.startsWith(p))
  return prefix ? text.slice(prefix.length) : text
}

function walk(value: unknown, path: string): unknown {
  let current = value
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

/** The part of a result a field names. 'result' and '' name the whole of it, unless it has a field of that name. */
function field(result: unknown, name: string): unknown {
  let value = result
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      // not JSON: only the whole of it can be named
    }
  }
  const hasIt = value !== null && typeof value === 'object' && name in value
  if (!name || (name === 'result' && !hasIt)) return result
  return walk(value, name)
}

export function mapOutput(result: unknown, outputMap: Record<string, string>): Record<string, unknown> {
  const update: Record<string, unknown> = {}
  for (const [source, target] of Object.entries(outputMap)) {
    update[without(target, ['$.state.', '$.'])] = field(result, without(source, ['$.state.', '$.subgraph.', '$.']))
  }
  return update
}
