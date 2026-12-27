/**
 * `@cuckcode/ui/apps`: the page format and its kit, for a host that shows and builds pages from blocks (AutoHUB's
 * Front Pages, C2c.1/C2c.2, and the app's own Apps tab). One definition, imported by both:
 *  - the document: its types, schema version, limits, block specs and tree walkers (`contract/app-document.ts`);
 *  - the validator (`validateAppDocument`, `validateAppRecord`, `formatAppIssues`; `contract/app-validate.ts`);
 *  - the expression language (`parseAppExpression`, `evaluateAppExpression`; `contract/app-expression.ts`);
 *  - the block components, the registry and AppView, which renders a document;
 *  - the builder (AppBuilder and its picker, properties panel, outline, JSON editor, issue list) and its hooks;
 *  - the two providers a host wraps them in (StringsProvider for text, UiProvider for toasts, tooltips, dialogs).
 *
 * The `src/api/contract/app-{document,expression,validate}.ts` files of the app re-export the same modules, so the
 * server's validator and this one are the same code.
 *
 * Not here, on purpose: the code-app frame (`AppCodeFrame`, `appRuntimePage`, exported from `@cuckcode/ui`). It reads
 * an HTML template through Vite's `?raw` and `import.meta.env`, which only a Vite host has. A host with its own
 * sandboxed frame passes it to AppView as `code`. The entry is checked in a bare host by `pnpm check:portability`.
 */

// The page format, the validator and the expression language.
export * from './contract/app-document.ts';
export * from './contract/app-validate.ts';
export * from './contract/app-expression.ts';
export { APP_QUOTAS } from './contract/app-quotas.ts';
export { collectionsOf } from './contract/app-collections.ts';
export type { AppDataRecord, MetricFormat } from './contract/app-contract.generated.ts';

// What a host wraps the kit in.
export { StringsProvider } from './adapters/strings.ts';
export type { StringParams, StringsAdapter, StringsProviderProps } from './adapters/strings.ts';
export { UiProvider } from './UiProvider/UiProvider.tsx';
export type { AsyncState, CopyText, UiProviderProps } from './types.ts';

// Rendering a document.
export { AppView } from './Apps/AppView/AppView.tsx';
export { AppBlockList } from './Apps/AppBlockList/AppBlockList.tsx';
export { AppHeadingBlock } from './Apps/AppHeadingBlock/AppHeadingBlock.tsx';
export { AppTextBlock } from './Apps/AppTextBlock/AppTextBlock.tsx';
export { AppImageBlock } from './Apps/AppImageBlock/AppImageBlock.tsx';
export { AppFormBlock } from './Apps/AppFormBlock/AppFormBlock.tsx';
export { AppInputBlock } from './Apps/AppInputBlock/AppInputBlock.tsx';
export { AppTableBlock } from './Apps/AppTableBlock/AppTableBlock.tsx';
export { AppListBlock } from './Apps/AppListBlock/AppListBlock.tsx';
export { AppChartBlock } from './Apps/AppChartBlock/AppChartBlock.tsx';
export { AppStatBlock } from './Apps/AppStatBlock/AppStatBlock.tsx';
export { AppButtonBlock } from './Apps/AppButtonBlock/AppButtonBlock.tsx';
export { AppTabsBlock } from './Apps/AppTabsBlock/AppTabsBlock.tsx';
export { AppCardBlock } from './Apps/AppCardBlock/AppCardBlock.tsx';
export { AppGridBlock } from './Apps/AppGridBlock/AppGridBlock.tsx';
export { AppModelBlock } from './Apps/AppModelBlock/AppModelBlock.tsx';
export { AppFieldControl } from './Apps/AppFieldControl/AppFieldControl.tsx';
export { AppTile } from './Apps/AppTile/AppTile.tsx';
export { AppDataPanel } from './Apps/AppDataPanel/AppDataPanel.tsx';
export { APP_BLOCKS, withoutAppBlocks } from './Apps/registry.ts';
export { useAppRuntime } from './Apps/runtime.ts';

// Building a document.
export { AppBuilder } from './Apps/AppBuilder/AppBuilder.tsx';
export { AppBlockPicker } from './Apps/AppBlockPicker/AppBlockPicker.tsx';
export { AppPropertiesPanel } from './Apps/AppPropertiesPanel/AppPropertiesPanel.tsx';
export { AppPropertyField } from './Apps/AppPropertyField/AppPropertyField.tsx';
export { AppOutline } from './Apps/AppOutline/AppOutline.tsx';
export { AppJsonEditor } from './Apps/AppJsonEditor/AppJsonEditor.tsx';
export { AppIssueList } from './Apps/AppIssueList/AppIssueList.tsx';
export { useAppHistory } from './Apps/AppBuilder/history.ts';
export { useAppPreviewData } from './Apps/preview-data.ts';

export type {
  AppActionResult,
  AppBlockDefinition,
  AppBlockListProps,
  AppBlockPickerProps,
  AppBlockProps,
  AppBlockRegistry,
  AppBuilderProps,
  AppButtonBlockProps,
  AppCardBlockProps,
  AppChartBlockProps,
  AppCollectionClear,
  AppDataPanelProps,
  AppFieldControlProps,
  AppFormBlockProps,
  AppGridBlockProps,
  AppHeadingBlockProps,
  AppHistory,
  AppImageBlockProps,
  AppInputBlockProps,
  AppIssueListProps,
  AppJsonEditorProps,
  AppListBlockProps,
  AppModelBlockProps,
  AppModelLoader,
  AppOutlineProps,
  AppPreviewData,
  AppPropertiesPanelProps,
  AppPropertyFieldProps,
  AppRecordAdd,
  AppRecordDelete,
  AppRuntime,
  AppStatBlockProps,
  AppTableBlockProps,
  AppTabsBlockProps,
  AppTextBlockProps,
  AppTileProps,
  AppVariableValue,
  AppViewProps,
} from './types.ts';
