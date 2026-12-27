/**
 * Generates the app types the UI kits name (A1.11): `packages/ui/src/contract/app-contract.generated.ts`.
 *
 * `@cuckcode/ui` and `@cuckcode/chat-ui` ship as TypeScript source, so a host's tsc reads every file it reaches. The
 * kits' props and adapters name types of the app's API contract (`src/api/contract`), the brand's scale steps
 * (`brand/types.ts`) and, through the contract, the tool-host protocol: paths outside both packages that a host
 * cannot resolve. This file holds exactly those declarations, copied from their one hand-written source with every
 * type they reach, so each kit import resolves inside `@cuckcode/ui`. The sources stay the definitions: the app and
 * the server keep importing them, the copy is structurally the same type, and `--check` fails when it drifts.
 *
 * Type-only: a `typeof CONST` is written out as the constant's type, so no value is declared and nothing runs.
 * Types the contract already re-exports from the kit (packages/ui/src/contract) are re-exported, not copied.
 *
 * Usage: node scripts/kit-contract-types.ts [--check]   (--check exits 1 when the file is stale; `pnpm
 * check:kit-contract`). A kit file that needs another contract type: add its name to KIT_CONTRACT_TYPES and run
 * `pnpm kit-contract`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { REPO_ROOT, toPosix } from './lib/paths.ts';

export const OUTPUT = 'packages/ui/src/contract/app-contract.generated.ts';

/** The package whose own files are re-exported rather than copied (the generated file lives in it). */
const KIT_SRC = 'packages/ui/src';

/** The names the kits import, by the module they are defined in (or re-exported through). */
export const KIT_CONTRACT_TYPES: Readonly<Record<string, readonly string[]>> = {
  'src/api/contract/index.ts': [
    'AgentPart',
    'AgentPartAction',
    'AgentPartType',
    'ApiErrorBody',
    'AppAction',
    'AppBlock',
    'AppBlockType',
    'AppButtonBlock',
    'AppCardBlock',
    'AppChartBlock',
    'AppCollection',
    'AppDataRecord',
    'AppDocument',
    'AppField',
    'AppFieldValue',
    'AppFormBlock',
    'AppGridBlock',
    'AppHeadingBlock',
    'AppImageBlock',
    'AppInputBlock',
    'AppIssue',
    'AppKind',
    'AppListBlock',
    'AppModelBlock',
    'AppPartAction',
    'AppPropEntry',
    'AppStatBlock',
    'AppTab',
    'AppTableBlock',
    'AppTabsBlock',
    'AppTextBlock',
    'AppVariable',
    'ApprovalActionDef',
    'ApprovalData',
    'ApprovalEffect',
    'ApprovalFieldSchema',
    'ApprovalPreview',
    'ApprovalPreviewDataMap',
    'ApprovalRequest',
    'ApprovalScope',
    'ApprovalStatus',
    'Attachment',
    'BlockAppDocument',
    'CheckpointPart',
    'CodeAppDocument',
    'CodeCompletionItem',
    'CodeCompletionKind',
    'CodeDiagnostic',
    'CodeDiagnosticSeverity',
    'CodeDiffQuery',
    'CodeEntryKind',
    'CodeFile',
    'CodeFileList',
    'CodeFileWritten',
    'CodeFolderCreated',
    'CodeLspMethod',
    'CodeLspResult',
    'CodePosition',
    'CodeSearchMatch',
    'CodeSearchQuery',
    'CodeSearchResult',
    'CodeTestRun',
    'CodeToolHostKind',
    'CodeTreeListing',
    'CodeUploadConflictChoice',
    'CodeUploadPlaced',
    'CommandPart',
    'CommandStatus',
    'CommitCodeRequest',
    'CreateCodeBranchRequest',
    'CreateCodeFolderRequest',
    'DashboardWidget',
    'DashboardWidgetKind',
    'DiffHunk',
    'FileEditHunk',
    'FileEditPart',
    'GitBranchListOutput',
    'GitBranchOutput',
    'GitCommitOutput',
    'GitDiffOutput',
    'GitFileState',
    'GitStatusOutput',
    'HunkDecision',
    'Id',
    'IsoTimestamp',
    'Message',
    'MessageAuthor',
    'MessagePart',
    'MessagePartType',
    'MessageRole',
    'MessageStatus',
    'MessageVersions',
    'MetricFormat',
    'PermissionDecision',
    'PermissionMode',
    'PermissionRequestPart',
    'PermissionRequestStatus',
    'PlanPart',
    'PlanTodo',
    'PlanTodoStatus',
    'PluginManifest',
    'PluginPermission',
    'ReactionSummary',
    'SearchOperatorTable',
    'SendCodeMessageRequest',
    'SheetPaletteColor',
    'StreamLifecycleEvent',
    'StreamOutcome',
    'SubagentEscalation',
    'SubagentStatus',
    'SubagentSummary',
    'SubagentWorker',
    'SwitchCodeBranchRequest',
    'TestCase',
    'TestFailure',
    'TestFailureSummary',
    'TestRunPart',
    'TestRunStatus',
    'TestSuite',
    'TestSummary',
    'ThreadSummary',
    'TimeSeriesWidget',
    'TrustLevel',
    'WorkerSpendSummary',
    'WriteCodeFileRequest',
  ],
  'brand/types.ts': ['IconSize', 'SpaceStep', 'TypeScaleStep'],
};

type Copyable = ts.InterfaceDeclaration | ts.TypeAliasDeclaration;

interface Copied {
  readonly node: Copyable;
  readonly name: string;
  readonly file: string;
}

function isCopyable(node: ts.Node): node is Copyable {
  return (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && ts.isSourceFile(node.parent);
}

function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

/** The doc comment directly above a declaration (not a section comment or file header further up). */
function docComment(node: ts.Node, text: string): string {
  const ranges = ts.getLeadingCommentRanges(text, node.pos) ?? [];
  const last = ranges.at(-1);
  if (last === undefined || !text.startsWith('/**', last.pos)) return '';
  const gap = text.slice(last.end, node.getStart());
  if (gap.trim() !== '' || gap.split('\n').length > 2) return '';
  return `${text.slice(last.pos, last.end)}\n`;
}

export function renderKitContract(root: string = REPO_ROOT, roots = KIT_CONTRACT_TYPES): string {
  const base = ts.getParsedCommandLineOfConfigFile(
    path.join(root, 'tsconfig.base.json'),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      },
    },
  );
  if (base === undefined) throw new Error('tsconfig.base.json did not parse');
  const program = ts.createProgram(
    Object.keys(roots).map((file) => path.join(root, file)),
    { ...base.options, jsx: ts.JsxEmit.ReactJSX, types: [] },
  );
  const checker = program.getTypeChecker();
  const kitDir = path.join(root, KIT_SRC) + path.sep;
  const outDir = path.dirname(path.join(root, OUTPUT));
  const rel = (file: string): string => toPosix(path.relative(root, file));

  const copied = new Map<Copyable, Copied>();
  const byName = new Map<string, string>(); // name → where it comes from, to refuse two declarations of one name
  const kitNames = new Map<string, Set<string>>(); // kit file → names imported from it
  const rootNames: string[] = [];
  const queue: Copyable[] = [];

  const claim = (name: string, from: string): void => {
    const other = byName.get(name);
    if (other !== undefined && other !== from) {
      throw new Error(`two types named ${name} (${other} and ${from}): rename one or import it under one name`);
    }
    byName.set(name, from);
  };

  /** Records what a symbol needs: a kit file to import from, or a declaration to copy. */
  const need = (input: ts.Symbol, where: string): void => {
    const symbol = resolveAlias(checker, input);
    for (const decl of symbol.declarations ?? []) {
      const sf = decl.getSourceFile();
      if (sf.isDeclarationFile || sf.fileName.includes(`${path.sep}node_modules${path.sep}`)) continue;
      if (sf.fileName.startsWith(kitDir)) {
        if (!ts.isSourceFile(decl.parent) && !ts.isModuleBlock(decl.parent)) continue;
        claim(symbol.name, rel(sf.fileName));
        let set = kitNames.get(sf.fileName);
        if (set === undefined) kitNames.set(sf.fileName, (set = new Set()));
        set.add(symbol.name);
        continue;
      }
      const topLevelValue =
        ts.isVariableDeclaration(decl) &&
        ts.isVariableStatement(decl.parent.parent) &&
        ts.isSourceFile(decl.parent.parent.parent);
      if (!ts.isSourceFile(decl.parent) && !topLevelValue) continue; // a property, a type parameter, a local
      if (!isCopyable(decl)) {
        throw new Error(
          `${where} needs ${symbol.name} (${rel(sf.fileName)}), which is not a type: only types are copied`,
        );
      }
      if (copied.has(decl)) continue;
      claim(symbol.name, rel(sf.fileName));
      copied.set(decl, { node: decl, name: symbol.name, file: sf.fileName });
      queue.push(decl);
    }
  };

  for (const [file, names] of Object.entries(roots)) {
    const sf = program.getSourceFile(path.join(root, file));
    const moduleSymbol = sf === undefined ? undefined : checker.getSymbolAtLocation(sf);
    if (moduleSymbol === undefined) throw new Error(`${file} did not load`);
    const exports = new Map(checker.getExportsOfModule(moduleSymbol).map((s) => [s.name, s]));
    for (const name of names) {
      const symbol = exports.get(name);
      if (symbol === undefined) throw new Error(`${file} exports no ${name}`);
      need(symbol, file);
      rootNames.push(name);
    }
  }

  /** The copy's text: `typeof CONST` becomes the constant's type, so the file declares no value. */
  const render = (decl: Copyable): string => {
    const sf = decl.getSourceFile();
    const start = decl.getStart();
    const edits: { start: number; end: number; text: string }[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isTypeQueryNode(node)) {
        const target = checker.getSymbolAtLocation(
          ts.isQualifiedName(node.exprName) ? node.exprName.right : node.exprName,
        );
        const valueDecl = target === undefined ? undefined : resolveAlias(checker, target).valueDeclaration;
        if (valueDecl !== undefined && ts.isVariableDeclaration(valueDecl) && valueDecl.type !== undefined) {
          visit(valueDecl.type); // its annotation names types the copy then needs
          edits.push({ start: node.getStart(), end: node.getEnd(), text: valueDecl.type.getText() });
        } else {
          const text = checker.typeToString(
            checker.getTypeAtLocation(node),
            undefined,
            ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType,
          );
          const bare = ts.isParenthesizedTypeNode(node.parent) || !/[\s|&]/.test(text.replace(/'[^']*'/g, "''"));
          edits.push({ start: node.getStart(), end: node.getEnd(), text: bare ? text : `(${text})` });
        }
        return;
      }
      if (ts.isQualifiedName(node)) {
        const left = checker.getSymbolAtLocation(node.left);
        if (left !== undefined && resolveAlias(checker, left).flags & ts.SymbolFlags.ValueModule) {
          throw new Error(`${rel(sf.fileName)}: ${node.getText()} names a type through a namespace import`);
        }
      }
      if (ts.isIdentifier(node) && node !== decl.name) {
        const symbol = checker.getSymbolAtLocation(node);
        if (symbol !== undefined) {
          const resolved = resolveAlias(checker, symbol);
          const top = (resolved.declarations ?? []).some((d) => ts.isSourceFile(d.parent));
          if (top && resolved.name !== node.text) {
            throw new Error(`${rel(sf.fileName)}: ${node.text} is an import of ${resolved.name} under another name`);
          }
          need(symbol, rel(sf.fileName));
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(decl, visit);
    let text = sf.text.slice(start, decl.getEnd());
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      text = text.slice(0, edit.start - start) + edit.text + text.slice(edit.end - start);
    }
    const exported = decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
    return `${docComment(decl, sf.text)}${exported ? '' : 'export '}${text}`;
  };

  const texts = new Map<Copyable, string>();
  while (queue.length > 0) {
    const decl = queue.shift();
    if (decl !== undefined) texts.set(decl, render(decl));
  }

  const kitImports = [...kitNames]
    .map(([file, names]) => {
      let spec = toPosix(path.relative(outDir, file));
      if (!spec.startsWith('.')) spec = `./${spec}`;
      return `import type { ${[...names].sort().join(', ')} } from '${spec}';`;
    })
    .sort();
  const reexports = rootNames.filter((name) => [...kitNames.values()].some((set) => set.has(name))).sort();

  const groups = new Map<string, Copied[]>();
  for (const entry of copied.values()) {
    const list = groups.get(entry.file) ?? [];
    list.push(entry);
    groups.set(entry.file, list);
  }
  const sections = [...groups]
    .sort(([a], [b]) => (rel(a) < rel(b) ? -1 : 1))
    .map(([file, entries]) => {
      const body = entries
        .sort((a, b) => a.node.pos - b.node.pos)
        .map((entry) => texts.get(entry.node) ?? '')
        .join('\n\n');
      return `// ── ${rel(file)}\n\n${body}`;
    });

  return [
    '/* GENERATED by scripts/kit-contract-types.ts from the files named below — do not edit. Run `pnpm kit-contract`. */',
    '',
    '/**',
    " * The app's types the UI kits name, copied with every type they reach so each import resolves inside",
    ' * @cuckcode/ui (a host reads the kits as source). The named files stay the definitions; this copy is the same',
    ' * shape, checked by `pnpm check:kit-contract`. Type-only: nothing here exists at runtime.',
    ' */',
    '',
    ...kitImports,
    ...(kitImports.length > 0 ? [''] : []),
    ...(reexports.length > 0 ? [`export type { ${reexports.join(', ')} };`, ''] : []),
    sections.join('\n\n'),
    '',
  ].join('\n');
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } });
  const file = path.join(REPO_ROOT, OUTPUT);
  const next = renderKitContract();
  if (values.check === true) {
    let current = '';
    try {
      current = readFileSync(file, 'utf8');
    } catch {
      /* missing counts as stale */
    }
    if (current !== next) {
      console.error(`${OUTPUT} is stale: run \`pnpm kit-contract\``);
      process.exit(1);
    }
  } else writeFileSync(file, next);
}
