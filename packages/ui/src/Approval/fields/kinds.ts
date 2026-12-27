/** The library's field widgets by key (the registry's `fields`), and the Yes / No words of a read-only boolean. */
import type { ComponentType } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ApprovalFieldWidgetProps } from '../../types.ts';
import {
  ArrayFieldWidget,
  BooleanFieldWidget,
  EnumFieldWidget,
  MultilineFieldWidget,
  NumberFieldWidget,
  StringFieldWidget,
} from './fields.tsx';

/** The widgets by key (widget › format › `enum` › type). */
export const DEFAULT_APPROVAL_FIELDS: Readonly<Record<string, ComponentType<ApprovalFieldWidgetProps>>> = {
  string: StringFieldWidget,
  multiline: MultilineFieldWidget,
  email: StringFieldWidget,
  uri: StringFieldWidget,
  number: NumberFieldWidget,
  integer: NumberFieldWidget,
  boolean: BooleanFieldWidget,
  enum: EnumFieldWidget,
  array: ArrayFieldWidget,
};

/** Yes / No words for a boolean shown read-only. */
export const booleanText = (value: boolean) => (value ? t('ui.approval.fields.yes') : t('ui.approval.fields.no'));
