/**
 * Per-language readers over a tree-sitter syntax tree (./treesitter.ts walks it): which node types are definitions
 * (and of which `SymbolKind`), how a definition is named, which nodes import, call or inherit. Node types are the
 * grammars' own (each grammar's `node-types.json`); a node type missing here is simply walked through.
 *
 * Tables in code rather than `tags.scm` query files: the same captures, without copying each grammar's queries.
 */
import type { Node } from '@vscode/tree-sitter-wasm';
import type { SymbolKind } from '../../../../src/api/contract/knowledge-index.ts';
import type { ExtractedImport, RefKind } from './types.ts';

export interface DefContext {
  /** The enclosing symbol's kind (a function in a class is a method), or null at the top. */
  readonly parentKind: SymbolKind | null;
  readonly header: boolean;
  readonly jsx: boolean;
}

export interface Def {
  readonly kind: SymbolKind;
  readonly name: string;
  /** The receiver a qualified definition names (`Foo` of `void Foo::bar()`), joined into the qualified name. */
  readonly scope?: string;
}

export interface Ref {
  readonly name: string;
  readonly receiver: string | null;
  readonly kind: RefKind;
}

export interface LanguageSpec {
  /** A definition this node is, or null. */
  def(node: Node, context: DefContext): Def | null;
  /** The imports this node makes (and then it is not walked into), or null. */
  imports(node: Node): readonly Omit<ExtractedImport, 'line'>[] | null;
  /** The references this node makes (its children are still walked). */
  refs(node: Node): readonly Ref[];
  /** Whether the definition at `node` is visible outside its file. */
  exported(node: Node, name: string): boolean;
  /** The node whose members a too-big definition is split by. */
  body(node: Node): Node | null;
}

export const text = (node: Node | null | undefined): string => node?.text ?? '';
export const field = (node: Node, name: string): Node | null => node.childForFieldName(name);
const named = (node: Node): Node[] => node.namedChildren.filter((child): child is Node => child !== null);
const unquote = (value: string): string => value.replace(/^[`'"]|[`'"]$/g, '');
const lastSegment = (value: string): string => value.split(/::|\.|->/).at(-1) ?? value;
const isPascal = (name: string): boolean => /^[A-Z][A-Za-z0-9]*$/.test(name);
const HTTP_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'head', 'options']);

/** The first string argument of a call, unquoted, or null. */
function firstStringArg(call: Node): string | null {
  const args = field(call, 'arguments');
  const first = args === null ? undefined : named(args)[0];
  if (first === undefined) return null;
  if (first.type === 'string' || first.type === 'template_string' || first.type === 'string_literal')
    return unquote(first.text);
  return null;
}

// ── TypeScript, TSX, JavaScript ────────────────────────────────────────────────────────────────────────────────

const TS_FUNCTION_VALUES = new Set(['arrow_function', 'function_expression', 'function', 'generator_function']);

const tsSpec: LanguageSpec = {
  def(node, context) {
    const name = text(field(node, 'name'));
    const fn = (): SymbolKind => (context.jsx && isPascal(name) ? 'component' : 'function');
    switch (node.type) {
      case 'function_declaration':
      case 'generator_function_declaration':
        return name === '' ? null : { kind: fn(), name };
      case 'class_declaration':
      case 'abstract_class_declaration':
        return name === '' ? null : { kind: 'class', name };
      case 'method_definition':
        return name === '' ? null : { kind: 'method', name };
      case 'interface_declaration':
        return { kind: 'interface', name };
      case 'type_alias_declaration':
        return { kind: 'type', name };
      case 'enum_declaration':
        return { kind: 'enum', name };
      case 'internal_module':
      case 'module':
        return name === '' ? null : { kind: 'namespace', name: unquote(name) };
      case 'public_field_definition': {
        const value = field(node, 'value');
        return value !== null && TS_FUNCTION_VALUES.has(value.type) && name !== '' ? { kind: 'method', name } : null;
      }
      case 'variable_declarator': {
        const id = field(node, 'name');
        if (id?.type !== 'identifier') return null;
        const value = field(node, 'value');
        if (value !== null && TS_FUNCTION_VALUES.has(value.type)) return { kind: fn(), name: id.text };
        // Only a module-level `const` is a symbol (a local variable is not).
        const declaration = node.parent;
        const top = declaration?.parent;
        const atTop = top?.type === 'program' || (top?.type === 'export_statement' && top.parent?.type === 'program');
        if (!atTop || declaration?.type !== 'lexical_declaration' || !declaration.text.startsWith('const')) return null;
        return { kind: 'const', name: id.text };
      }
      case 'call_expression': {
        const callee = field(node, 'function');
        if (callee === null) return null;
        // Tests: it('…') / test('…').
        if (callee.type === 'identifier' && (callee.text === 'it' || callee.text === 'test')) {
          const title = firstStringArg(node);
          return title === null ? null : { kind: 'test', name: title.slice(0, 120) };
        }
        if (callee.type !== 'member_expression') return null;
        const property = text(field(callee, 'property'));
        const object = text(field(callee, 'object'));
        const first = firstStringArg(node);
        if (first === null) return null;
        // Routes: `routes.add('listOrgs', …)` (Fastify contract routes) and `router.get('/path', …)`.
        if (property === 'add' && /routes$/i.test(object)) return { kind: 'route', name: first };
        if (HTTP_VERBS.has(property) && first.startsWith('/'))
          return { kind: 'route', name: `${property.toUpperCase()} ${first}` };
        return null;
      }
      default:
        return null;
    }
  },
  imports(node) {
    if (node.type === 'import_statement' || (node.type === 'export_statement' && field(node, 'source') !== null)) {
      const source = field(node, 'source');
      if (source === null) return null;
      const names: string[] = [];
      for (const specifier of node.descendantsOfType(['import_specifier', 'export_specifier'])) {
        if (specifier !== null) names.push(text(field(specifier, 'name')));
      }
      const clause = named(node).find((child) => child.type === 'import_clause');
      const defaultName = clause === undefined ? undefined : named(clause).find((child) => child.type === 'identifier');
      if (defaultName !== undefined) names.push('default');
      return [{ spec: unquote(source.text), kind: 'import', names, system: false }];
    }
    if (node.type === 'call_expression') {
      const callee = field(node, 'function');
      const spec = firstStringArg(node);
      if (spec !== null && (callee?.type === 'import' || (callee?.type === 'identifier' && callee.text === 'require')))
        return [{ spec, kind: callee.type === 'import' ? 'import' : 'require', names: [], system: false }];
    }
    return null;
  },
  refs(node) {
    if (node.type === 'call_expression') {
      const callee = field(node, 'function');
      if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
      if (callee?.type === 'member_expression') {
        const object = field(callee, 'object');
        return [
          {
            name: text(field(callee, 'property')),
            receiver: object?.type === 'identifier' || object?.type === 'this' ? object.text : null,
            kind: 'calls',
          },
        ];
      }
      return [];
    }
    if (node.type === 'new_expression') {
      const constructor = field(node, 'constructor');
      return constructor?.type === 'identifier' ? [{ name: constructor.text, receiver: null, kind: 'calls' }] : [];
    }
    if (node.type === 'extends_clause') {
      return named(node)
        .filter((child) => child.type === 'identifier' || child.type === 'member_expression')
        .map((child) => ({ name: lastSegment(child.text), receiver: null, kind: 'extends' as const }));
    }
    if (node.type === 'implements_clause' || node.type === 'extends_type_clause') {
      return named(node).map((child) => ({
        name: lastSegment(child.text.replace(/<.*$/s, '')),
        receiver: null,
        kind: node.type === 'implements_clause' ? ('implements' as const) : ('extends' as const),
      }));
    }
    return [];
  },
  exported(node) {
    let current: Node | null = node;
    for (let depth = 0; depth < 3 && current !== null; depth += 1) {
      if (current.type === 'export_statement') return true;
      current = current.parent;
    }
    return false;
  },
  body: (node) =>
    field(node, 'body') ?? (node.type === 'variable_declarator' ? field(field(node, 'value') ?? node, 'body') : null),
};

// ── Python ─────────────────────────────────────────────────────────────────────────────────────────────────────

const pySpec: LanguageSpec = {
  def(node, context) {
    const name = text(field(node, 'name'));
    if (node.type === 'class_definition') return name === '' ? null : { kind: 'class', name };
    if (node.type === 'function_definition') {
      if (name === '') return null;
      if (name.startsWith('test_') || name === 'test') return { kind: 'test', name };
      return { kind: context.parentKind === 'class' ? 'method' : 'function', name };
    }
    if (node.type === 'decorator') {
      // `@router.get("/x")`, `@app.route('/x')`: the route the decorated function serves.
      const call = named(node).find((child) => child.type === 'call');
      const callee = call === undefined ? null : field(call, 'function');
      if (call === undefined || callee?.type !== 'attribute') return null;
      const verb = text(field(callee, 'attribute'));
      const path = firstStringArg(call);
      if (!path?.startsWith('/')) return null;
      if (HTTP_VERBS.has(verb)) return { kind: 'route', name: `${verb.toUpperCase()} ${path}` };
      if (verb === 'route' || verb === 'websocket') return { kind: 'route', name: path };
    }
    return null;
  },
  imports(node) {
    if (node.type === 'import_statement') {
      return node
        .childrenForFieldName('name')
        .filter((child): child is Node => child !== null)
        .map((child) => ({
          spec: child.type === 'aliased_import' ? text(field(child, 'name')) : child.text,
          kind: 'import' as const,
          names: [],
          system: false,
        }));
    }
    if (node.type === 'import_from_statement') {
      const module = field(node, 'module_name');
      const names = node
        .childrenForFieldName('name')
        .filter((child): child is Node => child !== null)
        .map((child) => (child.type === 'aliased_import' ? text(field(child, 'name')) : child.text));
      return module === null ? null : [{ spec: module.text, kind: 'import', names, system: false }];
    }
    return null;
  },
  refs(node) {
    if (node.type === 'call') {
      const callee = field(node, 'function');
      if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
      if (callee?.type === 'attribute') {
        const object = field(callee, 'object');
        return [
          {
            name: text(field(callee, 'attribute')),
            receiver: object?.type === 'identifier' ? object.text : null,
            kind: 'calls',
          },
        ];
      }
      return [];
    }
    if (node.type === 'class_definition') {
      const bases = field(node, 'superclasses');
      return bases === null
        ? []
        : named(bases)
            .filter((child) => child.type === 'identifier' || child.type === 'attribute')
            .map((child) => ({ name: lastSegment(child.text), receiver: null, kind: 'extends' as const }));
    }
    return [];
  },
  exported: (_node, name) => !name.startsWith('_'),
  body: (node) => field(node, 'body'),
};

// ── Rust ───────────────────────────────────────────────────────────────────────────────────────────────────────

const RUST_KINDS: Readonly<Record<string, SymbolKind>> = {
  function_item: 'function',
  function_signature_item: 'method',
  struct_item: 'struct',
  union_item: 'struct',
  enum_item: 'enum',
  trait_item: 'trait',
  mod_item: 'module',
  macro_definition: 'macro',
  const_item: 'const',
  static_item: 'const',
  type_item: 'type',
};

const rustSpec: LanguageSpec = {
  def(node, context) {
    if (node.type === 'impl_item') {
      const type = text(field(node, 'type')).replace(/<.*$/s, '');
      return type === '' ? null : { kind: 'impl', name: type };
    }
    const kind = RUST_KINDS[node.type];
    const name = text(field(node, 'name'));
    if (kind === undefined || name === '') return null;
    if (kind === 'function' && (context.parentKind === 'impl' || context.parentKind === 'trait'))
      return { kind: 'method', name };
    if (kind === 'function' && /^test_|_test$/.test(name)) return { kind: 'function', name };
    return { kind, name };
  },
  imports(node) {
    if (node.type === 'use_declaration') {
      const argument = field(node, 'argument');
      return argument === null ? null : [{ spec: argument.text, kind: 'use', names: [], system: false }];
    }
    if (node.type === 'mod_item' && field(node, 'body') === null) {
      return [{ spec: text(field(node, 'name')), kind: 'mod', names: [], system: false }];
    }
    return null;
  },
  refs(node) {
    if (node.type === 'call_expression') {
      const callee = field(node, 'function');
      if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
      if (callee?.type === 'scoped_identifier')
        return [{ name: text(field(callee, 'name')), receiver: text(field(callee, 'path')) || null, kind: 'calls' }];
      if (callee?.type === 'field_expression')
        return [{ name: text(field(callee, 'field')), receiver: null, kind: 'calls' }];
      return [];
    }
    if (node.type === 'macro_invocation') {
      const macro = text(field(node, 'macro'));
      return macro === '' ? [] : [{ name: lastSegment(macro), receiver: null, kind: 'calls' }];
    }
    if (node.type === 'impl_item') {
      const trait = field(node, 'trait');
      return trait === null
        ? []
        : [{ name: lastSegment(trait.text.replace(/<.*$/s, '')), receiver: null, kind: 'implements' }];
    }
    return [];
  },
  exported: (node) => named(node).some((child) => child.type === 'visibility_modifier'),
  body: (node) => field(node, 'body'),
};

// ── Go ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const goSpec: LanguageSpec = {
  def(node) {
    const name = text(field(node, 'name'));
    switch (node.type) {
      case 'function_declaration':
        return name === '' ? null : { kind: name.startsWith('Test') ? 'test' : 'function', name };
      case 'method_declaration': {
        const receiver = field(node, 'receiver');
        const type = receiver === null ? '' : (/\*?\s*([A-Za-z_]\w*)\s*\)/.exec(receiver.text)?.[1] ?? '');
        return name === '' ? null : type === '' ? { kind: 'method', name } : { kind: 'method', name, scope: type };
      }
      case 'type_spec': {
        const type = field(node, 'type')?.type;
        const kind: SymbolKind = type === 'struct_type' ? 'struct' : type === 'interface_type' ? 'interface' : 'type';
        return name === '' ? null : { kind, name };
      }
      case 'const_spec':
        return name === '' ? null : { kind: 'const', name: name.split(',')[0]?.trim() ?? name };
      default:
        return null;
    }
  },
  imports(node) {
    if (node.type !== 'import_spec') return null;
    const spec = unquote(text(field(node, 'path')));
    return spec === '' ? null : [{ spec, kind: 'import', names: [], system: false }];
  },
  refs(node) {
    if (node.type !== 'call_expression') return [];
    const callee = field(node, 'function');
    if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
    if (callee?.type === 'selector_expression')
      return [{ name: text(field(callee, 'field')), receiver: text(field(callee, 'operand')) || null, kind: 'calls' }];
    return [];
  },
  exported: (_node, name) => /^[A-Z]/.test(name),
  body: (node) => field(node, 'body') ?? field(node, 'type'),
};

// ── C and C++ ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The name a declarator declares: the innermost identifier, with its `A::` scope. */
function declared(declarator: Node | null): { name: string; scope: string | null } | null {
  let current = declarator;
  for (let depth = 0; current !== null && depth < 8; depth += 1) {
    switch (current.type) {
      case 'identifier':
      case 'field_identifier':
      case 'type_identifier':
      case 'destructor_name':
      case 'operator_name':
        return { name: current.text, scope: null };
      case 'qualified_identifier': {
        const name = field(current, 'name');
        const scope = text(field(current, 'scope'));
        const inner = declared(name);
        return inner === null
          ? null
          : { name: inner.name, scope: inner.scope === null ? scope : `${scope}::${inner.scope}` };
      }
      default:
        current = field(current, 'declarator');
    }
  }
  return null;
}

function hasFunctionDeclarator(node: Node | null): boolean {
  let current = node;
  for (let depth = 0; current !== null && depth < 8; depth += 1) {
    if (current.type === 'function_declarator') return true;
    current = field(current, 'declarator');
  }
  return false;
}

const cSpec: LanguageSpec = {
  def(node, context) {
    switch (node.type) {
      case 'function_definition': {
        const found = declared(field(node, 'declarator'));
        if (found === null) return null;
        const method = found.scope !== null || context.parentKind === 'class' || context.parentKind === 'struct';
        return found.scope === null
          ? { kind: method ? 'method' : 'function', name: found.name }
          : { kind: 'method', name: found.name, scope: found.scope };
      }
      case 'declaration':
      case 'field_declaration': {
        // A prototype is a definition where the interface lives: a header, or a class body.
        const inClass = context.parentKind === 'class' || context.parentKind === 'struct';
        if (!(context.header || inClass) || !hasFunctionDeclarator(field(node, 'declarator'))) return null;
        const found = declared(field(node, 'declarator'));
        return found === null ? null : { kind: inClass ? 'method' : 'function', name: found.name };
      }
      case 'class_specifier':
      case 'struct_specifier':
      case 'union_specifier': {
        const name = text(field(node, 'name'));
        if (name === '' || field(node, 'body') === null) return null;
        return { kind: node.type === 'class_specifier' ? 'class' : 'struct', name: lastSegment(name) };
      }
      case 'enum_specifier': {
        const name = text(field(node, 'name'));
        return name === '' || field(node, 'body') === null ? null : { kind: 'enum', name };
      }
      case 'namespace_definition': {
        const name = text(field(node, 'name'));
        return name === '' ? null : { kind: 'namespace', name };
      }
      case 'preproc_def':
      case 'preproc_function_def': {
        const name = text(field(node, 'name'));
        return name === '' || /_H(PP)?_?$|_INCLUDED$/.test(name) ? null : { kind: 'macro', name };
      }
      case 'type_definition': {
        const found = declared(field(node, 'declarator'));
        return found === null ? null : { kind: 'type', name: found.name };
      }
      default:
        return null;
    }
  },
  imports(node) {
    if (node.type !== 'preproc_include') return null;
    const path = field(node, 'path');
    if (path === null) return null;
    const system = path.type === 'system_lib_string';
    return [{ spec: path.text.replace(/^[<"]|[>"]$/g, ''), kind: 'include', names: [], system }];
  },
  refs(node) {
    if (node.type === 'call_expression') {
      const callee = field(node, 'function');
      if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
      if (callee?.type === 'field_expression')
        return [{ name: text(field(callee, 'field')), receiver: null, kind: 'calls' }];
      if (callee?.type === 'qualified_identifier') {
        const found = declared(callee);
        return found === null ? [] : [{ name: found.name, receiver: found.scope, kind: 'calls' }];
      }
      return [];
    }
    if (node.type === 'base_class_clause') {
      return named(node)
        .filter((child) => child.type === 'type_identifier' || child.type === 'qualified_identifier')
        .map((child) => ({ name: lastSegment(child.text), receiver: null, kind: 'extends' as const }));
    }
    return [];
  },
  exported: () => true,
  body: (node) => field(node, 'body'),
};

// ── Java and C# ────────────────────────────────────────────────────────────────────────────────────────────────

const JVM_KINDS: Readonly<Record<string, SymbolKind>> = {
  class_declaration: 'class',
  record_declaration: 'class',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
  struct_declaration: 'struct',
  method_declaration: 'method',
  constructor_declaration: 'method',
  namespace_declaration: 'namespace',
  file_scoped_namespace_declaration: 'namespace',
};

const jvmSpec: LanguageSpec = {
  def(node) {
    const kind = JVM_KINDS[node.type];
    const name = text(field(node, 'name'));
    return kind === undefined || name === '' ? null : { kind, name };
  },
  imports(node) {
    if (node.type === 'import_declaration' || node.type === 'using_directive') {
      const spec = node.text
        .replace(/^(import|using)\s+(static\s+)?/, '')
        .replace(/;\s*$/, '')
        .trim();
      return spec === '' ? null : [{ spec, kind: 'import', names: [], system: false }];
    }
    return null;
  },
  refs(node) {
    if (node.type === 'method_invocation')
      return [{ name: text(field(node, 'name')), receiver: text(field(node, 'object')) || null, kind: 'calls' }];
    if (node.type === 'invocation_expression') {
      const callee = field(node, 'function');
      if (callee?.type === 'identifier') return [{ name: callee.text, receiver: null, kind: 'calls' }];
      if (callee?.type === 'member_access_expression')
        return [
          { name: text(field(callee, 'name')), receiver: text(field(callee, 'expression')) || null, kind: 'calls' },
        ];
      return [];
    }
    if (node.type === 'object_creation_expression') {
      const type = field(node, 'type');
      return type === null
        ? []
        : [{ name: lastSegment(type.text.replace(/<.*$/s, '')), receiver: null, kind: 'calls' }];
    }
    if (node.type === 'superclass' || node.type === 'super_interfaces' || node.type === 'base_list') {
      return node
        .descendantsOfType(['type_identifier', 'identifier'])
        .filter((child): child is Node => child !== null)
        .map((child) => ({
          name: child.text,
          receiver: null,
          kind: node.type === 'super_interfaces' ? ('implements' as const) : ('extends' as const),
        }));
    }
    return [];
  },
  exported: (node) =>
    /\bpublic\b/.test(named(node).find((child) => child.type === 'modifiers' || child.type === 'modifier')?.text ?? ''),
  body: (node) => field(node, 'body'),
};

// ── Shell, Ruby, PHP, CSS ──────────────────────────────────────────────────────────────────────────────────────

const shellSpec: LanguageSpec = {
  def: (node) => (node.type === 'function_definition' ? { kind: 'function', name: text(field(node, 'name')) } : null),
  imports: () => null,
  refs: (node) =>
    node.type === 'command' && text(field(node, 'name')) !== ''
      ? [{ name: text(field(node, 'name')), receiver: null, kind: 'calls' }]
      : [],
  exported: () => true,
  body: (node) => field(node, 'body'),
};

const RUBY_KINDS: Readonly<Record<string, SymbolKind>> = {
  method: 'method',
  singleton_method: 'method',
  class: 'class',
  module: 'module',
};

const rubySpec: LanguageSpec = {
  def(node) {
    const kind = RUBY_KINDS[node.type];
    const name = text(field(node, 'name'));
    return kind === undefined || name === '' ? null : { kind, name };
  },
  imports(node) {
    if (node.type !== 'call' || !['require', 'require_relative'].includes(text(field(node, 'method')))) return null;
    const argument = field(node, 'arguments');
    const first = argument === null ? undefined : named(argument)[0];
    return first === undefined ? null : [{ spec: unquote(first.text), kind: 'require', names: [], system: false }];
  },
  refs: (node) =>
    node.type === 'call' && text(field(node, 'method')) !== ''
      ? [{ name: text(field(node, 'method')), receiver: text(field(node, 'receiver')) || null, kind: 'calls' }]
      : [],
  exported: () => true,
  body: (node) => field(node, 'body'),
};

const PHP_KINDS: Readonly<Record<string, SymbolKind>> = {
  function_definition: 'function',
  method_declaration: 'method',
  class_declaration: 'class',
  interface_declaration: 'interface',
  trait_declaration: 'trait',
  enum_declaration: 'enum',
};

const phpSpec: LanguageSpec = {
  def(node) {
    const kind = PHP_KINDS[node.type];
    const name = text(field(node, 'name'));
    return kind === undefined || name === '' ? null : { kind, name };
  },
  imports: (node) =>
    node.type === 'namespace_use_clause' ? [{ spec: node.text, kind: 'use', names: [], system: false }] : null,
  refs: (node) =>
    node.type === 'function_call_expression' && field(node, 'function') !== null
      ? [{ name: lastSegment(text(field(node, 'function'))), receiver: null, kind: 'calls' }]
      : [],
  exported: () => true,
  body: (node) => field(node, 'body'),
};

const cssSpec: LanguageSpec = {
  def: () => null,
  imports: (node) =>
    node.type === 'import_statement'
      ? [
          {
            spec: unquote(node.text.replace(/^@import\s+(url\()?|\)?\s*;?\s*$/g, '')),
            kind: 'import',
            names: [],
            system: false,
          },
        ]
      : null,
  refs: () => [],
  exported: () => false,
  body: () => null,
};

export const SPECS: Readonly<Record<string, LanguageSpec>> = {
  typescript: tsSpec,
  tsx: tsSpec,
  javascript: tsSpec,
  python: pySpec,
  rust: rustSpec,
  go: goSpec,
  c: cSpec,
  cpp: cSpec,
  java: jvmSpec,
  csharp: jvmSpec,
  bash: shellSpec,
  ruby: rubySpec,
  php: phpSpec,
  css: cssSpec,
};
