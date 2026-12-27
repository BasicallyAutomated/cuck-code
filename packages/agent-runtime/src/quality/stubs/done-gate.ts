/**
 * The done gate's seam (lane GATE, A5.44): ../../done/gate.ts. At a turn's end that changed files it asks the host's
 * close gate (the definition of done's `closeTask`) or the runtime's own report, and sends a red change back. A turn
 * that changed nothing, or one with nothing to judge it by, passes as before round two.
 */
export { doneGate } from '../../done/gate.ts';
