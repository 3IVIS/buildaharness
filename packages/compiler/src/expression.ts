// The grammar of a condition expression: parsed once, checked by codegen-guard.ts and written out per target language.
//
// or := and (('||'|'or') and)*; and := unary (('&&'|'and') unary)*; unary := ('!'|'not') unary | comparison;
// comparison := operand (operator operand)?; operand := $.path | number | string | true/false/null | '(' or ')'.
//
// adapter/codegen_guard.py holds the same grammar for the API's validator.

// ASCII spaces only, as Python's re.ASCII
const TOKEN = /[ \t\n\r\f\v]*(?:(?<path>\$(?:\.[A-Za-z_]\w*|\[\d+\])+)|(?<number>-?\d+(?:\.\d+)?)|(?<string>'[^'"\\\x00-\x08\x0a-\x1f\x85\u2028\u2029{}`$]*'|"[^'"\\\x00-\x08\x0a-\x1f\x85\u2028\u2029{}`$]*")|(?<word>[A-Za-z_]\w*)|(?<op>==|!=|>=|<=|&&|\|\||>|<|!|\(|\)))/y
const COMPARISONS = new Set(['==', '!=', '>', '>=', '<', '<=', 'contains', 'in'])
const LITERALS: Record<string, 'true' | 'false' | 'null'> = { true: 'true', True: 'true', false: 'false', False: 'false', null: 'null', None: 'null' }

export type Expression =
  | { kind: 'or' | 'and'; items: Expression[] }
  | { kind: 'not'; item: Expression }
  | { kind: 'compare'; op: string; left: Expression; right: Expression }
  | { kind: 'group'; item: Expression }
  | { kind: 'path' | 'number' | 'string'; text: string }
  | { kind: 'literal'; value: 'true' | 'false' | 'null' }

/** Why an expression is refused: it holds a character the grammar has no word for, or the words are in no valid order. */
export class ExpressionError extends Error {
  override name = 'ExpressionError'
  constructor(readonly at: 'token' | 'grammar') {
    super('unsupported condition expression')
  }
}

/** The parsed expression, or null for one that says nothing. */
export function parseExpression(source: string): Expression | null {
  const tokens: { kind: string; text: string }[] = []
  let position = 0
  while (/[^ \t\n\r\f\v]/.test(source.slice(position))) {
    TOKEN.lastIndex = position
    const match = TOKEN.exec(source)
    if (!match?.groups) throw new ExpressionError('token')
    const [kind, text] = Object.entries(match.groups).find(([, v]) => v !== undefined) as [string, string]
    tokens.push({ kind, text })
    position = TOKEN.lastIndex
  }
  if (!tokens.length) return null

  let index = 0
  const fail = () => new ExpressionError('grammar')
  const peek = () => tokens[index]?.text ?? ''
  const take = () => {
    const token = tokens[index]
    if (!token) throw fail()
    index += 1
    return token
  }
  const operand = (depth: number): Expression => {
    const { kind, text } = take()
    if (text === '(') {
      const item = disjunction(depth + 1)
      if (take().text !== ')') throw fail()
      return { kind: 'group', item }
    }
    if (kind === 'path' || kind === 'number' || kind === 'string') return { kind, text }
    if (Object.prototype.hasOwnProperty.call(LITERALS, text)) return { kind: 'literal', value: LITERALS[text]! }
    throw fail()
  }
  const unary = (depth: number): Expression => {
    if (depth > 20) throw fail()
    if (peek() === '!' || peek() === 'not') {
      take()
      return { kind: 'not', item: unary(depth + 1) }
    }
    const left = operand(depth)
    if (!COMPARISONS.has(peek())) return left
    const op = take().text
    return { kind: 'compare', op, left, right: operand(depth) }
  }
  const chain = (kind: 'or' | 'and', symbol: string, next: (depth: number) => Expression) => (depth: number): Expression => {
    const items = [next(depth)]
    while (peek() === symbol || peek() === kind) {
      take()
      items.push(next(depth))
    }
    return items.length === 1 ? items[0]! : { kind, items }
  }
  const conjunction = chain('and', '&&', unary)
  const disjunction: (depth: number) => Expression = chain('or', '||', conjunction)

  const parsed = disjunction(0)
  if (index !== tokens.length) throw fail()
  return parsed
}

// a leading zero is a syntax error in both target languages
const number = (text: string) => (/^-?0\d/.test(text) ? String(Number(text)) : text)

/** As Python. `path` writes the lookup of a $. path. */
export function toPython(e: Expression, path: (p: string) => string): string {
  const write = (x: Expression): string => {
    switch (x.kind) {
      case 'or':
      case 'and':
        return x.items.map(write).join(` ${x.kind} `)
      case 'not':
        return `not ${write(x.item)}`
      case 'group':
        return `(${write(x.item)})`
      case 'compare':
        if (x.op === 'contains') return `${write(x.right)} in (${write(x.left)} or '')`
        if (x.op === 'in') return `${write(x.left)} in (${write(x.right)} or '')`
        return `${write(x.left)} ${x.op} ${write(x.right)}`
      case 'path':
        return path(x.text)
      case 'number':
        return number(x.text)
      case 'string':
        return x.text
      case 'literal':
        return { true: 'True', false: 'False', null: 'None' }[x.value]
    }
  }
  return write(e)
}

/** As JavaScript. */
export function toJavaScript(e: Expression, path: (p: string) => string): string {
  const write = (x: Expression): string => {
    switch (x.kind) {
      case 'or':
        return x.items.map(write).join(' || ')
      case 'and':
        return x.items.map(write).join(' && ')
      case 'not':
        // `!a == b` would negate only a
        return x.item.kind === 'compare' ? `!(${write(x.item)})` : `!${write(x.item)}`
      case 'group':
        return `(${write(x.item)})`
      case 'compare':
        if (x.op === 'contains') return `(${write(x.left)} ?? '').includes(${write(x.right)})`
        if (x.op === 'in') return `(${write(x.right)} ?? '').includes(${write(x.left)})`
        return `${write(x.left)} ${x.op} ${write(x.right)}`
      case 'path':
        return path(x.text)
      case 'number':
        return number(x.text)
      case 'string':
        return x.text
      case 'literal':
        return x.value
    }
  }
  return write(e)
}

/** The word a `... contains 'X'` termination condition looks for, without the quotes written around it. */
export function terminationKeyword(expression: string): string {
  let word = (expression.split(' contains ').pop() ?? '').trim()
  while (word.startsWith("'") || word.startsWith('"')) word = word.slice(1)
  while (word.endsWith("'") || word.endsWith('"')) word = word.slice(0, -1)
  return word
}
