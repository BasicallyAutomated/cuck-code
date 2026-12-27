/**
 * Help text that describes every library form control rendered inside a container — SettingRow puts its
 * description here, and FieldBase (text fields, text areas, selects, checkboxes, switches) and
 * SegmentedControl add it to their `aria-describedby`. Without it the row's help text would be a paragraph
 * that screen-reader users tabbing from control to control never hear.
 */
import { createContext, useContext } from 'react';

export const InheritedDescriptionContext = createContext<string | undefined>(undefined);

/** Id of the enclosing container's description, if any. */
export function useInheritedDescription(): string | undefined {
  return useContext(InheritedDescriptionContext);
}
