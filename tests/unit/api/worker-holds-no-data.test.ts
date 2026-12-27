/**
 * "api.worker holds no data": every string value in src/api/worker/** must be a protocol constant, never
 * content (titles, messages, fixtures) — that lives in src/mocks/*.mock.ts. Enforced type-aware, as a
 * lint would be: a letter-containing string literal is allowed only when it is
 *  - a module specifier, or a literal *type*;
 *  - checked against a literal union by the compiler (discriminants, enum-like params, `case` labels and
 *    `===` against such a union) — i.e. a protocol constant the contract types enumerate;
 *  - declared in an `as const` table (a named constant set, e.g. HTTP header names);
 *  - the operand of a `typeof` comparison, or the message of a `new …Error(…)` (diagnostics).
 */
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Vitest runs from the repo root (vitest.config.ts); `import.meta.url` is a dev-server URL under jsdom. */
const ROOT = `${ts.sys.getCurrentDirectory()}/`;
const LETTER = /\p{L}/u;

/** A union of string literals (ignoring `undefined`/`null`, as in `x?.kind === 'a'`). */
function isLiteralUnion(type: ts.Type | undefined): boolean {
  if (!type) return false;
  const parts = (type.isUnion() ? type.types : [type]).filter(
    (part) => (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0,
  );
  return parts.length > 0 && parts.every((part) => part.isStringLiteral());
}

/** Inside `… as const` within the same function (or module scope). */
function insideConstAssertion(node: ts.Node): boolean {
  let current: ts.Node = node.parent;
  // Typed as always present, but undefined above the SourceFile: stop there (or at a function boundary).
  while (!ts.isSourceFile(current) && !ts.isFunctionLike(current)) {
    if (
      (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) &&
      ts.isTypeReferenceNode(current.type) &&
      current.type.typeName.getText() === 'const'
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

function allowed(node: ts.StringLiteralLike | ts.TemplateLiteralLikeNode, checker: ts.TypeChecker): boolean {
  if (!LETTER.test(node.text)) return true;
  const parent = node.parent;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) {
    return true;
  }
  if (ts.isLiteralTypeNode(parent)) return true;
  if (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (insideConstAssertion(node)) return true;
  if (ts.isNewExpression(parent) && parent.expression.getText().endsWith('Error')) return true;
  if (ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind)) {
    const other = parent.left === node ? parent.right : parent.left;
    if (ts.isTypeOfExpression(other)) return true;
    if (isLiteralUnion(checker.getTypeAtLocation(other))) return true;
  }
  if (ts.isCaseClause(parent) && isLiteralUnion(checker.getTypeAtLocation(parent.parent.parent.expression))) {
    return true;
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return isLiteralUnion(checker.getContextualType(node));
  }
  return false;
}

interface Violation {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function scan(program: ts.Program, include: (fileName: string) => boolean): Violation[] {
  const checker = program.getTypeChecker();
  const violations: Violation[] = [];
  for (const source of program.getSourceFiles()) {
    if (!include(source.fileName)) continue;
    const visit = (node: ts.Node): void => {
      if (
        (ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node)) &&
        !allowed(node, checker)
      ) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        violations.push({ file: source.fileName.slice(ROOT.length), line: line + 1, text: node.text });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return violations;
}

function workerProgram(extra?: { readonly fileName: string; readonly text: string }): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile(
    `${ROOT}tsconfig.worker.json`,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
      },
    },
  );
  if (!config) throw new Error('tsconfig.worker.json did not parse');
  const host = ts.createCompilerHost(config.options);
  if (extra) {
    const fileExists = host.fileExists.bind(host);
    const getSourceFile = host.getSourceFile.bind(host);
    host.fileExists = (fileName) => fileName === extra.fileName || fileExists(fileName);
    host.getSourceFile = (fileName, languageVersion, ...rest) =>
      fileName === extra.fileName
        ? ts.createSourceFile(fileName, extra.text, languageVersion)
        : getSourceFile(fileName, languageVersion, ...rest);
  }
  const rootNames = extra ? [...config.fileNames, extra.fileName] : config.fileNames;
  return ts.createProgram({ rootNames, options: config.options, host });
}

const inWorkerDir = (fileName: string) => fileName.startsWith(`${ROOT}src/api/worker/`);

describe('src/api/worker holds no data', () => {
  it('has no string values beyond protocol constants', () => {
    const program = workerProgram();
    const files = program.getSourceFiles().filter((source) => inWorkerDir(source.fileName));
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(scan(program, inWorkerDir)).toEqual([]);
  }, 60_000);

  it('the scanner flags content and accepts typed constants (self-test)', () => {
    const fileName = `${ROOT}src/api/worker/__scanner_fixture__.ts`;
    const text = [
      "import type { MessageRole } from '../contract/index.ts';",
      "export const title = 'Welcome aboard';",
      "export const role: MessageRole = 'assistant';",
      "export const TABLE = { header: 'content-type' } as const;",
      "export const check = (x: unknown) => typeof x === 'string';",
      "export const fail = () => new Error('diagnostic text');",
      'export const greet = (name: string) => `Hello ${name}`;',
    ].join('\n');
    const program = workerProgram({ fileName, text });
    const found = scan(program, (name) => name === fileName).map((violation) => violation.text);
    expect(found).toEqual(['Welcome aboard', 'Hello ']);
  }, 60_000);
});
