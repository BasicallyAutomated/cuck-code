/**
 * "Explain this formula", done deterministically from the formula itself: a one-line summary of what the whole
 * formula does and one step per function call and operator, from the registry's summaries. The mock backend
 * answers the sheet assistant's explain action with it; a real backend would ask a model (and may send this along
 * as grounding). English only: it is server text, shown as data.
 *
 * Environment-neutral (main thread and workers).
 */
import { getFunction } from './functions/index.ts';
import { formatFormula, isFormulaInput, parseFormula, walkFormula, type FormulaAst } from './parse.ts';

export interface FormulaExplanation {
  /** False when the input is not a formula or does not parse (the summary says which). */
  readonly ok: boolean;
  readonly summary: string;
  readonly steps: readonly string[];
}

const COMPARISONS: Readonly<Record<string, string>> = {
  '=': 'equals',
  '<>': 'differs from',
  '<': 'is less than',
  '>': 'is greater than',
  '<=': 'is at most',
  '>=': 'is at least',
};

const text = (ast: FormulaAst): string => formatFormula(ast);

function describeOperand(ast: FormulaAst): string {
  switch (ast.type) {
    case 'ref':
      return ast.sheet === null ? `cell ${text(ast)}` : `cell ${text(ast).split('!').pop() ?? ''} on ${ast.sheet}`;
    case 'range':
      return ast.sheet === null
        ? `the cells ${text(ast)}`
        : `the cells ${text(ast).split('!').pop() ?? ''} on ${ast.sheet}`;
    case 'string':
      return `the text "${ast.value}"`;
    case 'group':
      return ast.inner.type === 'ref' || ast.inner.type === 'range' || ast.inner.type === 'string'
        ? describeOperand(ast.inner)
        : text(ast);
    default:
      return text(ast);
  }
}

function describeBinary(ast: Extract<FormulaAst, { readonly type: 'binary' }>): string {
  const left = describeOperand(ast.left);
  const right = describeOperand(ast.right);
  switch (ast.op) {
    case '+':
      return `Adds ${left} and ${right}.`;
    case '-':
      return `Subtracts ${right} from ${left}.`;
    case '*':
      return `Multiplies ${left} by ${right}.`;
    case '/':
      return `Divides ${left} by ${right}.`;
    case '^':
      return `Raises ${left} to the power of ${right}.`;
    case '&':
      return `Joins ${left} and ${right} into one text.`;
    default:
      return `Checks whether ${left} ${COMPARISONS[ast.op] ?? ast.op} ${right} (TRUE or FALSE).`;
  }
}

function describeCall(ast: Extract<FormulaAst, { readonly type: 'call' }>): string {
  const spec = getFunction(ast.name);
  const args = ast.args.filter((arg) => arg.type !== 'missing').map(describeOperand);
  if (spec === undefined) return `${ast.name} is not a known function, so the cell shows #NAME?.`;
  const on = args.length === 0 ? '' : ` (${args.join(', ')})`;
  return `${ast.name} ${spec.summary}${on}.`;
}

/** A plain-English explanation of a formula input (`=SUM(B2:B9)/COUNT(B2:B9)`). */
export function describeFormula(input: string): FormulaExplanation {
  if (!isFormulaInput(input)) {
    return { ok: false, summary: 'This cell holds a value, not a formula.', steps: [] };
  }
  const parsed = parseFormula(input.slice(1));
  if (!parsed.ok) return { ok: false, summary: `The formula cannot be read: ${parsed.message}.`, steps: [] };
  let root = parsed.ast;
  while (root.type === 'group') root = root.inner;
  const steps: string[] = [];
  for (const node of walkFormula(parsed.ast)) {
    if (node.type === 'call') steps.push(describeCall(node));
    else if (node.type === 'binary' && node !== root) steps.push(describeBinary(node));
  }
  let summary: string;
  switch (root.type) {
    case 'call':
      summary = describeCall(root).replace(/^(\S+) /, 'Uses $1, which ');
      break;
    case 'binary':
      summary = describeBinary(root);
      break;
    case 'ref':
    case 'range':
      summary = `Shows the value of ${describeOperand(root)}.`;
      break;
    default:
      summary = `Shows ${text(root)}.`;
  }
  return { ok: true, summary, steps };
}
