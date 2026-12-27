/** A string that came from a host's strings adapter. The kit's text props accept only this (literals fail typecheck). */
export type CopyText = string & { readonly __copyText: unique symbol };
