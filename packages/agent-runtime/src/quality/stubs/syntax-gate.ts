/**
 * The syntax gate's seam (lane GATE, A5.44): the runtime's gate with its built-in parsers (TypeScript and JSON),
 * ../../tools/files/syntax-gate.ts. A host adds parsers there (a server adds Python). An edit the gate cannot read,
 * or a file no parser covers, is allowed as before round two.
 */
export { syntaxGate } from '../../tools/files/syntax-gate.ts';
