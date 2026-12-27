/**
 * Public surface of the UI library. Features import ONLY from here ('packages/ui/src'), never from component
 * internals, Base UI, react-router Link, lucide-react or react-virtuoso (lint-enforced).
 * The export NAMES and the prop types in ./types.ts are a frozen contract.
 */

/*
 * Cascade layers. The kit's stylesheets sit in `@layer components`; a host declares the order
 * (`@layer reset, tokens, base, features, components, utilities;`) before any of them loads. the app gets
 * the statement from its generated token stylesheet (`virtual:brand-tokens.css`, imported first by src/main.tsx);
 * the kit itself imports no app module (A1.11).
 */
export * from './types.ts';
export { ICON_NAMES } from './Icon/names.ts';
export { isBrandGlyph } from './Icon/family.ts';
export { useAnnounce } from './Announcer/useAnnounce.ts';
export { formatValue } from './Chart/format.ts';
export { ActivityList } from './ActivityList/ActivityList.tsx';
export { Avatar } from './Avatar/Avatar.tsx';
export { AvatarButton } from './AvatarButton/AvatarButton.tsx';
export { Badge } from './Badge/Badge.tsx';
export { BarChart } from './Chart/BarChart.tsx';
export { BarList } from './Chart/BarList.tsx';
export { Box } from './Box/Box.tsx';
export { BrandMark } from './BrandMark/BrandMark.tsx';
export { Button } from './Button/Button.tsx';
export { Callout } from './Callout/Callout.tsx';
export { Card } from './Card/Card.tsx';
export { Checkbox } from './Checkbox/Checkbox.tsx';
export { CodeBlock } from './CodeBlock/CodeBlock.tsx';
export { ComposerAction } from './ComposerAction/ComposerAction.tsx';
export { ComposerSendSlot } from './ComposerSendSlot/ComposerSendSlot.tsx';
export { ComposerField } from './ComposerField/ComposerField.tsx';
export { DashboardGrid } from './DashboardGrid/DashboardGrid.tsx';
export { DescriptionList } from './DescriptionList/DescriptionList.tsx';
export { Disclosure } from './Disclosure/Disclosure.tsx';
export { Dialog } from './Dialog/Dialog.tsx';
export { Divider } from './Divider/Divider.tsx';
export { DonutChart } from './Chart/DonutChart.tsx';
export { EmptyState } from './EmptyState/EmptyState.tsx';
export { ErrorState } from './ErrorState/ErrorState.tsx';
export { Grid } from './Grid/Grid.tsx';
export { Heading } from './Heading/Heading.tsx';
export { Icon } from './Icon/Icon.tsx';
export { IconButton } from './IconButton/IconButton.tsx';
export { Inline } from './Inline/Inline.tsx';
export { Kbd } from './Kbd/Kbd.tsx';
export { LineChart } from './Chart/LineChart.tsx';
export { Link } from './Link/Link.tsx';
export { Menu } from './Menu/Menu.tsx';
export { Meter } from './Meter/Meter.tsx';
export { NavAction } from './NavAction/NavAction.tsx';
export { NavItem } from './NavItem/NavItem.tsx';
export { PageEdge } from './PageEdge/PageEdge.tsx';
export { Popover } from './Popover/Popover.tsx';
export { ScrollArea } from './ScrollArea/ScrollArea.tsx';
export { ScrollAreaViewport } from './ScrollArea/ScrollAreaViewport.tsx';
export { Select } from './Select/Select.tsx';
export { SegmentedControl } from './SegmentedControl/SegmentedControl.tsx';
export { SettingRow } from './SettingRow/SettingRow.tsx';
export { SettingsSection } from './SettingsSection/SettingsSection.tsx';
export { Skeleton } from './Skeleton/Skeleton.tsx';
export { Sparkline } from './Chart/Sparkline.tsx';
export { Spinner } from './Spinner/Spinner.tsx';
export { Stack } from './Stack/Stack.tsx';
export { Stat } from './Stat/Stat.tsx';
export { StatusIndicator } from './StatusIndicator/StatusIndicator.tsx';
export { StateView } from './StateView/StateView.tsx';
export { SwellIndicator } from './SwellIndicator/SwellIndicator.tsx';
export { Switch } from './Switch/Switch.tsx';
export { Table, TableBody, TableCell, TableHead, TableRow } from './Table/Table.tsx';
export { Tabs } from './Tabs/Tabs.tsx';
export { Text } from './Text/Text.tsx';
export { TextArea } from './TextArea/TextArea.tsx';
export { TextField } from './TextField/TextField.tsx';
export { Tile } from './Tile/Tile.tsx';
export { useToast } from './Toast/useToast.ts';
export { Tooltip } from './Tooltip/Tooltip.tsx';
export { UiProvider } from './UiProvider/UiProvider.tsx';
export { VirtualList } from './VirtualList/VirtualList.tsx';
export { VisuallyHidden } from './VisuallyHidden/VisuallyHidden.tsx';
export { Widget } from './Widget/Widget.tsx';
export { MentionSuggest } from './Chat/MentionSuggest/MentionSuggest.tsx';
export { applyMention, findMentionQuery, useMentionSuggest } from './Chat/MentionSuggest/mention.ts';
export type { MentionQuery, MentionSuggestController, MentionSuggestOptions } from './Chat/MentionSuggest/mention.ts';
export { useCaretAnchor } from './Chat/MentionSuggest/caret.ts';
export { Sheet } from './Sheet/Sheet.tsx';
export { ConfirmDialog } from './ConfirmDialog/ConfirmDialog.tsx';
export { ContextMenu } from './ContextMenu/ContextMenu.tsx';
export { CommandPalette } from './CommandPalette/CommandPalette.tsx';
export { HoverCard } from './HoverCard/HoverCard.tsx';
export { ProfileCard } from './ProfileCard/ProfileCard.tsx';
export { Lightbox } from './Lightbox/Lightbox.tsx';
export { Breadcrumbs } from './Breadcrumbs/Breadcrumbs.tsx';
export { Pagination } from './Pagination/Pagination.tsx';
export { Stepper } from './Stepper/Stepper.tsx';
export { SplitPane } from './SplitPane/SplitPane.tsx';
export { Tree } from './Tree/Tree.tsx';
export { Toolbar } from './Toolbar/Toolbar.tsx';
export { useConfirm } from './ConfirmDialog/useConfirm.ts';
export { Illustration } from './Illustration/Illustration.tsx';
export { ProgressBar } from './ProgressBar/ProgressBar.tsx';
export { Banner } from './Banner/Banner.tsx';
export { AvatarGroup } from './AvatarGroup/AvatarGroup.tsx';
export { PresenceDot } from './PresenceDot/PresenceDot.tsx';
export { CountBadge } from './CountBadge/CountBadge.tsx';
export { Timeline } from './Timeline/Timeline.tsx';
export { DataTable } from './DataTable/DataTable.tsx';
export { RadioGroup } from './RadioGroup/RadioGroup.tsx';
export { Slider } from './Slider/Slider.tsx';
export { NumberField } from './NumberField/NumberField.tsx';
export { Combobox } from './Combobox/Combobox.tsx';
export { TagInput } from './TagInput/TagInput.tsx';
export { Chip } from './Chip/Chip.tsx';
export { PasswordField } from './PasswordField/PasswordField.tsx';
export { OtpField } from './OtpField/OtpField.tsx';
export { FileDropzone } from './FileDropzone/FileDropzone.tsx';
export { Calendar } from './Calendar/Calendar.tsx';
export { DatePicker } from './DatePicker/DatePicker.tsx';
export { TimeField } from './TimeField/TimeField.tsx';
export { DateRangePicker } from './DateRangePicker/DateRangePicker.tsx';
export { Form } from './Form/Form.tsx';
export { ErrorSummary } from './ErrorSummary/ErrorSummary.tsx';
export { AttachmentChip } from './Chat/AttachmentChip/AttachmentChip.tsx';
export { AttachmentTile } from './Chat/AttachmentTile/AttachmentTile.tsx';
export { matchCommand } from './CommandPalette/match.ts';
export { NotificationList } from './NotificationList/NotificationList.tsx';
export { FileTile } from './FileTile/FileTile.tsx';
export { fileTypeLabel } from './FileTile/file-type.ts';
export { formatBytes, formatClock } from './Chat/format.ts';
export { DropOverlay } from './DropOverlay/DropOverlay.tsx';
export { ColorField } from './ColorField/ColorField.tsx';
export { DocumentEditor } from './DocumentEditor/DocumentEditor.tsx';
export { TimeGrid } from './TimeGrid/TimeGrid.tsx';
export { MonthGrid } from './MonthGrid/MonthGrid.tsx';
export { AgendaList } from './AgendaList/AgendaList.tsx';
export { WeekStrip } from './WeekStrip/WeekStrip.tsx';
/** Date arithmetic for pages that drive the schedule views (local `YYYY-MM-DD` dates, locale week start). */
export { addDays, addMonths, localNow, monthViewDays, startOfMonth, todayIso, weekOf } from './lib/schedule.ts';
export { CoverSurface } from './CoverSurface/CoverSurface.tsx';
export { VoiceSwell } from './Media/VoiceSwell/VoiceSwell.tsx';
export { VoiceStatus } from './Media/VoiceStatus/VoiceStatus.tsx';
export { VoiceTranscript } from './Media/VoiceTranscript/VoiceTranscript.tsx';
export { PushToTalkButton } from './Media/PushToTalkButton/PushToTalkButton.tsx';
export { SpeechControls } from './Media/SpeechControls/SpeechControls.tsx';
export { VoiceStage } from './Media/VoiceStage/VoiceStage.tsx';
export { MediaStreamView } from './Media/MediaStreamView/MediaStreamView.tsx';
export { CallTile } from './Media/CallTile/CallTile.tsx';
export { CallGrid } from './Media/CallGrid/CallGrid.tsx';
export { CallControls } from './Media/CallControls/CallControls.tsx';
export { CallerIdentity } from './Media/CallerIdentity/CallerIdentity.tsx';
export { IncomingCall } from './Media/IncomingCall/IncomingCall.tsx';
export { CallDock } from './Media/CallDock/CallDock.tsx';
export { CallStage } from './Media/CallStage/CallStage.tsx';
export { CallLogEntry } from './Media/CallLogEntry/CallLogEntry.tsx';
export { ElapsedTime } from './Media/ElapsedTime/ElapsedTime.tsx';
export { ImageOption } from './Media/ImageOption/ImageOption.tsx';
export { ImagePlaceholder } from './Media/ImagePlaceholder/ImagePlaceholder.tsx';
export { ImageVariations } from './Media/ImageVariations/ImageVariations.tsx';
export { ImageGenerationCard } from './Media/ImageGenerationCard/ImageGenerationCard.tsx';
export { PromptComposer } from './Media/PromptComposer/PromptComposer.tsx';
export { MaskCanvas } from './Media/MaskCanvas/MaskCanvas.tsx';
export { ImageMaskEditor } from './Media/ImageMaskEditor/ImageMaskEditor.tsx';
export { MediaTile } from './Media/MediaTile/MediaTile.tsx';
export { MediaTransport } from './Media/MediaTransport/MediaTransport.tsx';
export { VideoPlayer } from './Media/VideoPlayer/VideoPlayer.tsx';
export { Watcher } from './Watcher/Watcher.tsx';
export { Wordmark } from './Wordmark/Wordmark.tsx';
export { IntroSequence } from './Intro/IntroSequence/IntroSequence.tsx';
export { IntroSplash } from './Intro/IntroSplash/IntroSplash.tsx';
export { KanbanBoard } from './Work/KanbanBoard/KanbanBoard.tsx';
export { SectionHeader } from './Work/SectionHeader/SectionHeader.tsx';
export { TaskCard } from './Work/TaskCard/TaskCard.tsx';
export { DetailPanel } from './Work/DetailPanel/DetailPanel.tsx';
export { ReviewPrompt } from './Work/ReviewPrompt/ReviewPrompt.tsx';
export { CommentThread } from './Work/CommentThread/CommentThread.tsx';
export { CommentItem } from './Work/CommentItem/CommentItem.tsx';
export { CommentComposer } from './Work/CommentComposer/CommentComposer.tsx';
export { ActivityFeed } from './Work/ActivityFeed/ActivityFeed.tsx';
export { ActivityFeedItem } from './Work/ActivityFeedItem/ActivityFeedItem.tsx';
export { MemberTable } from './Work/MemberTable/MemberTable.tsx';
export { PersonCell } from './Work/PersonCell/PersonCell.tsx';
export { PermissionMatrix } from './Work/PermissionMatrix/PermissionMatrix.tsx';
export { InviteForm } from './Work/InviteForm/InviteForm.tsx';
export { InviteList } from './Work/InviteList/InviteList.tsx';
export { AuditLogView } from './Work/AuditLogView/AuditLogView.tsx';
export { FilterBar } from './Work/FilterBar/FilterBar.tsx';
export { CopyField } from './CopyField/CopyField.tsx';
export { ProjectCard } from './Work/ProjectCard/ProjectCard.tsx';
export { CardHeader } from './CardHeader/CardHeader.tsx';
export { ActionBar } from './ActionBar/ActionBar.tsx';
export { PriceTag } from './Billing/PriceTag/PriceTag.tsx';
export { FeatureList } from './Billing/FeatureList/FeatureList.tsx';
export { PlanCard } from './Billing/PlanCard/PlanCard.tsx';
export { PricingTable } from './Billing/PricingTable/PricingTable.tsx';
export { UsageBar } from './Billing/UsageBar/UsageBar.tsx';
export { UsageMeter } from './Billing/UsageMeter/UsageMeter.tsx';
export { UsageMeterList } from './Billing/UsageMeterList/UsageMeterList.tsx';
export { InvoiceList } from './Billing/InvoiceList/InvoiceList.tsx';
export { PaymentMethodCard } from './Billing/PaymentMethodCard/PaymentMethodCard.tsx';
export { SubscriptionSummary } from './Billing/SubscriptionSummary/SubscriptionSummary.tsx';
export { LimitNotice } from './Billing/LimitNotice/LimitNotice.tsx';
export { LocalePicker } from './Platform/LocalePicker/LocalePicker.tsx';
export { FlagOverrideRow } from './Platform/FlagOverrideRow/FlagOverrideRow.tsx';
export { FlagOverridesPanel } from './Platform/FlagOverridesPanel/FlagOverridesPanel.tsx';
export { TourStepCard } from './Platform/TourStepCard/TourStepCard.tsx';
export { TourAnchor } from './Platform/TourAnchor/TourAnchor.tsx';
export { Tour } from './Platform/Tour/Tour.tsx';
/** Billing formatting (the catalog's locale) and the usage levels the meters and limit notices share. */
export { cardBrandName, formatMoney, usageLevel, usageText, USAGE_WARN_AT } from './Billing/format.ts';
export { invoiceColumns } from './Billing/InvoiceList/columns.tsx';
export { findTourAnchor } from './Platform/TourAnchor/anchor.ts';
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
export { AppFieldControl } from './Apps/AppFieldControl/AppFieldControl.tsx';
export { AppPropertiesPanel } from './Apps/AppPropertiesPanel/AppPropertiesPanel.tsx';
export { AppPropertyField } from './Apps/AppPropertyField/AppPropertyField.tsx';
export { AppBlockPicker } from './Apps/AppBlockPicker/AppBlockPicker.tsx';
export { AppTile } from './Apps/AppTile/AppTile.tsx';
export { AppGridBlock } from './Apps/AppGridBlock/AppGridBlock.tsx';
export { AppBuilder } from './Apps/AppBuilder/AppBuilder.tsx';
export { AppOutline } from './Apps/AppOutline/AppOutline.tsx';
export { AppJsonEditor } from './Apps/AppJsonEditor/AppJsonEditor.tsx';
export { AppIssueList } from './Apps/AppIssueList/AppIssueList.tsx';
export { ItemCard } from './ItemCard/ItemCard.tsx';
export { VersionList } from './VersionList/VersionList.tsx';
export { Figure } from './Figure/Figure.tsx';
export { FileViewer } from './FileViewer/FileViewer.tsx';
export { viewerFor as fileViewerFor } from './FileViewer/kinds.ts';
export { ShareDialog } from './ShareDialog/ShareDialog.tsx';
export { SidePanel } from './SidePanel/SidePanel.tsx';
export { SidePanelHeader } from './SidePanelHeader/SidePanelHeader.tsx';
export { AppCodeFrame } from './Apps/AppCodeFrame/AppCodeFrame.tsx';
export { AppDataPanel } from './Apps/AppDataPanel/AppDataPanel.tsx';
export { APP_BLOCKS, withoutAppBlocks } from './Apps/registry.ts';
export { useAppRuntime } from './Apps/runtime.ts';
export { useAppHistory } from './Apps/AppBuilder/history.ts';
export { useAppPreviewData } from './Apps/preview-data.ts';
export { appRuntimePage } from './Apps/AppCodeFrame/document.ts';
export { BlockingScreen } from './BlockingScreen/BlockingScreen.tsx';
export { UpdateStatus } from './UpdateStatus/UpdateStatus.tsx';
export { ColorSwatch } from './Tokens/ColorSwatch/ColorSwatch.tsx';
export { SchemeScope } from './Tokens/SchemeScope/SchemeScope.tsx';
export { ContrastBadge } from './Tokens/ContrastBadge/ContrastBadge.tsx';
export { ContrastList } from './Tokens/ContrastList/ContrastList.tsx';
export { CopyButton } from './CopyButton/CopyButton.tsx';
export { TokenValue } from './Tokens/TokenValue/TokenValue.tsx';
export { ColorSample } from './Tokens/ColorSample/ColorSample.tsx';
export { TokenCard } from './Tokens/TokenCard/TokenCard.tsx';
export { TokenScale } from './Tokens/TokenScale/TokenScale.tsx';
export { TokenSample } from './Tokens/TokenSample/TokenSample.tsx';
export { TypeSpecimen } from './Tokens/TypeSpecimen/TypeSpecimen.tsx';
export { ClearSpaceGuide } from './Tokens/ClearSpaceGuide/ClearSpaceGuide.tsx';
export { MetaLine } from './MetaLine/MetaLine.tsx';
export { StatusLine } from './StatusLine/StatusLine.tsx';
export { ListRow } from './ListRow/ListRow.tsx';
export { RowList } from './RowList/RowList.tsx';
export { PermissionControl } from './PermissionControl/PermissionControl.tsx';
export { ToolPermissionList } from './ToolPermissionList/ToolPermissionList.tsx';
export { MemoryList } from './MemoryList/MemoryList.tsx';
export { FileStatusList } from './FileStatusList/FileStatusList.tsx';
export { StepList } from './StepList/StepList.tsx';
export { RunCard } from './RunCard/RunCard.tsx';
export { UsageRing } from './UsageRing/UsageRing.tsx';
export { ColumnPanel } from './ColumnPanel/ColumnPanel.tsx';
export { CompareGrid } from './CompareGrid/CompareGrid.tsx';
export { ToggleGroupList } from './ToggleGroupList/ToggleGroupList.tsx';
export { SuggestionPopup } from './Chat/SuggestionPopup/SuggestionPopup.tsx';
export { IconTile } from './IconTile/IconTile.tsx';
export { FormDialog } from './FormDialog/FormDialog.tsx';
/** Inline completions: the generic list's keyboard hook, and the "/" prompt helpers. */
export { suggestionOptionId, useSuggestionList } from './Chat/SuggestionPopup/suggestion.ts';
export type { SuggestionListController, SuggestionListOptions } from './Chat/SuggestionPopup/suggestion.ts';
/** Fill thresholds shared by UsageRing and ContextMeter. */
export { DANGER_AT, WARN_AT, usageTone } from './UsageRing/usage.ts';
export { FieldsDialog } from './FieldsDialog/FieldsDialog.tsx';
export { HelpButton } from './Help/HelpButton/HelpButton.tsx';
export { UnreadDot } from './UnreadDot/UnreadDot.tsx';
export { HelpArticleList } from './Help/HelpArticleList/HelpArticleList.tsx';
export { HelpSearch } from './Help/HelpSearch/HelpSearch.tsx';
export { HelpCategoryList } from './Help/HelpCategoryList/HelpCategoryList.tsx';
export { HelpArticleHeader } from './Help/HelpArticleHeader/HelpArticleHeader.tsx';
export { HelpArticle } from './Help/HelpArticle/HelpArticle.tsx';
export { DiagnosticsPreview } from './Help/DiagnosticsPreview/DiagnosticsPreview.tsx';
export { FeedbackForm } from './Help/FeedbackForm/FeedbackForm.tsx';
export { ChangelogEntry } from './Help/ChangelogEntry/ChangelogEntry.tsx';
export { ChangelogList } from './Help/ChangelogList/ChangelogList.tsx';
export { AccessibilityOption } from './Personalize/AccessibilityOption/AccessibilityOption.tsx';
export { TextSizeControl } from './Personalize/TextSizeControl/TextSizeControl.tsx';
export { ThemePreview } from './Personalize/ThemePreview/ThemePreview.tsx';
export { ThemeCard } from './Personalize/ThemeCard/ThemeCard.tsx';
export { ThemePicker } from './Personalize/ThemePicker/ThemePicker.tsx';
export { QrCode } from './Security/QrCode/QrCode.tsx';
export { SecretKeyField } from './Security/SecretKeyField/SecretKeyField.tsx';
export { RecoveryCodeGrid } from './Security/RecoveryCodeGrid/RecoveryCodeGrid.tsx';
export { RecoveryCodeList } from './Security/RecoveryCodeList/RecoveryCodeList.tsx';
export { AuthenticatorSetup } from './Security/AuthenticatorSetup/AuthenticatorSetup.tsx';
export { SecurityMethodRow } from './Security/SecurityMethodRow/SecurityMethodRow.tsx';
export { DeviceRow } from './Security/DeviceRow/DeviceRow.tsx';
export { SessionList } from './Security/SessionList/SessionList.tsx';
export { LoginEventRow } from './Security/LoginEventRow/LoginEventRow.tsx';
export { LoginEventList } from './Security/LoginEventList/LoginEventList.tsx';
export { PasskeyRow } from './Security/PasskeyRow/PasskeyRow.tsx';
export { PasskeyList } from './Security/PasskeyList/PasskeyList.tsx';
export { ReauthDialog } from './Security/ReauthDialog/ReauthDialog.tsx';
export { CaptchaSlot } from './Security/CaptchaSlot/CaptchaSlot.tsx';
export { ConsentCategoryRow } from './Privacy/ConsentCategoryRow/ConsentCategoryRow.tsx';
export { ConsentPreferences } from './Privacy/ConsentPreferences/ConsentPreferences.tsx';
export { ConsentBanner } from './Privacy/ConsentBanner/ConsentBanner.tsx';
export { ExportRequestRow } from './Privacy/ExportRequestRow/ExportRequestRow.tsx';
export { ExportRequestList } from './Privacy/ExportRequestList/ExportRequestList.tsx';
export { DeletionChecklist } from './Privacy/DeletionChecklist/DeletionChecklist.tsx';
export { DeletionBlockerList } from './Privacy/DeletionBlockerList/DeletionBlockerList.tsx';
export { DeletionConfirmForm } from './Privacy/DeletionConfirmForm/DeletionConfirmForm.tsx';
export { RetentionPolicyRow } from './Privacy/RetentionPolicyRow/RetentionPolicyRow.tsx';
export { LegalDocument } from './Privacy/LegalDocument/LegalDocument.tsx';
export { AcceptTermsScreen } from './Privacy/AcceptTermsScreen/AcceptTermsScreen.tsx';
export { LegalLinks } from './Privacy/LegalLinks/LegalLinks.tsx';
export { TermsAgreementField } from './Privacy/TermsAgreementField/TermsAgreementField.tsx';
export { SafetyBanner } from './Moderation/SafetyBanner/SafetyBanner.tsx';
export { BlurredContent } from './Moderation/BlurredContent/BlurredContent.tsx';
export { WithheldNotice } from './Moderation/WithheldNotice/WithheldNotice.tsx';
export { SafetyGate } from './Moderation/SafetyGate/SafetyGate.tsx';
export { BlockedNotice } from './Moderation/BlockedNotice/BlockedNotice.tsx';
export { ReasonPicker } from './Moderation/ReasonPicker/ReasonPicker.tsx';
export { ReportDialog } from './Moderation/ReportDialog/ReportDialog.tsx';
export { ReportReceipt } from './Moderation/ReportReceipt/ReportReceipt.tsx';
export { ModerationContact } from './Moderation/ModerationContact/ModerationContact.tsx';
export { ReportStatusBadge } from './Moderation/ReportStatusBadge/ReportStatusBadge.tsx';
export { ReportStatusList } from './Moderation/ReportStatusList/ReportStatusList.tsx';
export { BlockedPeopleList } from './Moderation/BlockedPeopleList/BlockedPeopleList.tsx';
export { SeverityBadge } from './Moderation/SeverityBadge/SeverityBadge.tsx';
export { ModerationQueue } from './Moderation/ModerationQueue/ModerationQueue.tsx';
export { ModerationCaseView } from './Moderation/ModerationCaseView/ModerationCaseView.tsx';
export { CaseAge } from './Moderation/CaseAge/CaseAge.tsx';
export { CaseContext } from './Moderation/CaseContext/CaseContext.tsx';
export { SoftAsk } from './Reach/SoftAsk/SoftAsk.tsx';
export { PushSoftAsk } from './Reach/PushSoftAsk/PushSoftAsk.tsx';
export { NotificationMatrix } from './Reach/NotificationMatrix/NotificationMatrix.tsx';
export { NotificationMatrixRow } from './Reach/NotificationMatrixRow/NotificationMatrixRow.tsx';
export { ChannelToggle } from './Reach/ChannelToggle/ChannelToggle.tsx';
export { SharePicker } from './Reach/SharePicker/SharePicker.tsx';
export { SharePreview } from './Reach/SharePreview/SharePreview.tsx';
export { ShareDestination } from './Reach/ShareDestination/ShareDestination.tsx';
export { PermissionLabel } from './Work/PermissionLabel/PermissionLabel.tsx';
export { MemberPicker } from './Work/MemberPicker/MemberPicker.tsx';
export { AddMembersDialog } from './Work/AddMembersDialog/AddMembersDialog.tsx';
export { InviteCard } from './Work/InviteCard/InviteCard.tsx';
export { InviteStatusScreen } from './Work/InviteStatusScreen/InviteStatusScreen.tsx';
export { INVITE_STATUS_SPECS } from './Work/InviteStatusScreen/specs.ts';
/** True while an IntroSequence's splash is up: start-up popups (tours) wait for it. */
export { useIntroActive } from './Intro/IntroSequence/intro-context.ts';
/** Holds an IntroSequence's fade past `ready` while a page's own first content is still loading (capped). */
export { useIntroHold } from './Intro/IntroSequence/intro-context.ts';
export { IntroLanding } from './Intro/IntroLanding/IntroLanding.tsx';
export { CodePane } from './Code/CodePane/CodePane.tsx';
export { CodeEditor } from './Code/CodeEditor/CodeEditor.tsx';
export {
  CODE_LANGUAGES,
  codeLanguage,
  codeLanguageLabel,
  languageForPath,
  registerCodeLanguage,
} from './Code/languages.ts';
export type { CodeLanguageSpec } from './Code/languages.ts';
export { DiffView } from './Code/DiffView/DiffView.tsx';
export { DiffHunks } from './Code/DiffHunks/DiffHunks.tsx';
export { HunkActions } from './Code/HunkActions/HunkActions.tsx';
export { DiffStat } from './Code/DiffStat/DiffStat.tsx';
export { countDiffLines, hunkRangeLabel } from './Code/DiffHunks/diff-lines.ts';
export { Terminal } from './Code/Terminal/Terminal.tsx';
export { OutputLog } from './Code/OutputLog/OutputLog.tsx';
export { stripAnsi } from './Code/OutputLog/ansi.ts';
export { VirtualTree } from './Code/VirtualTree/VirtualTree.tsx';
export { FileTree } from './Code/FileTree/FileTree.tsx';
export { FILE_ICON_RULES, fileIconName } from './Code/file-icons.ts';
export type { FileIconRules, FileIconSubject } from './Code/file-icons.ts';
export { FileLabel } from './Code/FileLabel/FileLabel.tsx';
export { GitStatusBadge } from './Code/GitStatusBadge/GitStatusBadge.tsx';
export { SearchResults } from './Code/SearchResults/SearchResults.tsx';
export { ProblemsList } from './Code/ProblemsList/ProblemsList.tsx';
export { SeverityMark } from './Code/SeverityMark/SeverityMark.tsx';
export { TestResults } from './Code/TestResults/TestResults.tsx';
export { TestSummaryLine } from './Code/TestResults/TestSummaryLine.tsx';
export { EditorTabs } from './Code/EditorTabs/EditorTabs.tsx';
export { PanelTabs } from './Code/PanelTabs/PanelTabs.tsx';
export { StatusBar } from './Code/StatusBar/StatusBar.tsx';
export { StatusBarEntry } from './Code/StatusBar/StatusBarEntry.tsx';
export { PermissionModeBadge } from './Code/PermissionModeBadge/PermissionModeBadge.tsx';
export { PartCard, PartCardHeader } from './Code/PartCard/PartCard.tsx';
export { AgentPlanCard } from './Code/AgentPlanCard/AgentPlanCard.tsx';
export { TodoList } from './Code/TodoList/TodoList.tsx';
export { FileEditCard } from './Code/FileEditCard/FileEditCard.tsx';
export { CommandCard } from './Code/CommandCard/CommandCard.tsx';
export { PermissionPrompt } from './Code/PermissionPrompt/PermissionPrompt.tsx';
export { TestRunCard } from './Code/TestRunCard/TestRunCard.tsx';
export { CheckpointCard } from './Code/CheckpointCard/CheckpointCard.tsx';
export { AgentPartView, AgentPartsProvider } from './Code/AgentPartView/AgentPartView.tsx';
export { AGENT_PART_RENDERERS } from './Code/AgentPartView/registry.ts';
export { useAgentParts } from './Code/AgentPartView/context.ts';
export { WorkspaceLayout } from './Code/WorkspaceLayout/WorkspaceLayout.tsx';
export { AgentComposer } from './Code/AgentComposer/AgentComposer.tsx';
export { composerCommand } from './Code/AgentComposer/command.ts';
export { useComposerOptionsControl } from './Code/AgentComposer/options-control.ts';
export { PermissionModeSelect } from './Code/PermissionModeSelect/PermissionModeSelect.tsx';
export { ChangesList } from './Code/ChangesList/ChangesList.tsx';
export { CommitBox } from './Code/CommitBox/CommitBox.tsx';
export { BranchSwitcher } from './Code/BranchSwitcher/BranchSwitcher.tsx';
export { SearchQueryBar } from './Code/SearchQueryBar/SearchQueryBar.tsx';
export { RichTextEditor } from './RichText/RichTextEditor/RichTextEditor.tsx';
export { RichTextToolbar } from './RichText/RichTextToolbar/RichTextToolbar.tsx';
export { SlashCommandMenu } from './RichText/SlashCommandMenu/SlashCommandMenu.tsx';
export { RichTextLinkEditor } from './RichText/RichTextLinkEditor/RichTextLinkEditor.tsx';
export { EditorStatusBar } from './EditorStatusBar/EditorStatusBar.tsx';
/** The rich-text editor's formats, registries and pure helpers (none of them loads the editor itself). */
export { createHtmlFormat, createMarkdownFormat, looksLikeMarkdown } from './RichText/format/formats.ts';
export { toMarkdown } from './RichText/format/markdown.ts';
export type { MarkdownMarkRule, MarkdownSerializeOptions } from './RichText/format/markdown.ts';
export { toSafeHtml } from './RichText/format/html.ts';
export { cleanPastedHtml } from './RichText/RichTextEditor/paste-html.ts';
export { richTextShortcuts, richTextSlashCommands, richTextToolbar } from './RichText/RichTextEditor/commands.ts';
export { normalizeLinkHref } from './RichText/RichTextLinkEditor/link.ts';
export { citationsForExport, citationsToMarkdown, liftCitations } from './RichText/format/citations.ts';
export type { CitationSourceRef } from './RichText/format/citations.ts';
export { SelectionCheck } from './SelectionCheck/SelectionCheck.tsx';
export { TonePicker } from './TonePicker/TonePicker.tsx';
export { WhenPicker } from './WhenPicker/WhenPicker.tsx';
export { SearchQueryField } from './SearchQueryField/SearchQueryField.tsx';
/** The mail kit's helpers: times and people as lists write them, addresses, presets, rules in words, shortcuts. */
export { ExportDialog } from './Export/ExportDialog/ExportDialog.tsx';
export { ExportFormatPicker } from './Export/ExportFormatPicker/ExportFormatPicker.tsx';
export { PrintLayout } from './Export/PrintLayout/PrintLayout.tsx';
export { PrintToolbar } from './Export/PrintToolbar/PrintToolbar.tsx';
export { PrintPage } from './Export/PrintPage/PrintPage.tsx';
export { PrintHeader } from './Export/PrintHeader/PrintHeader.tsx';
export { PrintMessage } from './Export/PrintMessage/PrintMessage.tsx';
export { PrintBlock } from './Export/PrintBlock/PrintBlock.tsx';
export { CheckboxGroup } from './CheckboxGroup/CheckboxGroup.tsx';
export { SaveStatus } from './SaveStatus/SaveStatus.tsx';
export { MoneyText } from './Finance/MoneyText/MoneyText.tsx';
export { CategoryIcon } from './Finance/CategoryIcon/CategoryIcon.tsx';
export { CategoryBadge } from './Finance/CategoryBadge/CategoryBadge.tsx';
export { BudgetMeter } from './Finance/BudgetMeter/BudgetMeter.tsx';
export { AccountCard } from './Finance/AccountCard/AccountCard.tsx';
export { GoalCard } from './Finance/GoalCard/GoalCard.tsx';
export { RecurringRow } from './Finance/RecurringRow/RecurringRow.tsx';
export { TransactionPayee } from './Finance/TransactionPayee/TransactionPayee.tsx';
export { TransactionTable } from './Finance/TransactionTable/TransactionTable.tsx';
export { SplitEditor } from './Finance/SplitEditor/SplitEditor.tsx';
export { ColumnMapper } from './Finance/ColumnMapper/ColumnMapper.tsx';
export { transactionColumns } from './Finance/TransactionTable/columns.tsx';

export {
  BUDGET_WARN_AT,
  budgetLevel,
  CATEGORY_ICONS,
  convertMoney,
  formatAmount,
  moneyToNumber,
  numberToMinor,
  splitRemainder,
  type ExchangeRate,
} from './Finance/format.ts';
export { SecretReveal } from './Developer/SecretReveal/SecretReveal.tsx';
export { SecretDialog } from './Developer/SecretDialog/SecretDialog.tsx';
export { ScopeItem } from './Developer/ScopeItem/ScopeItem.tsx';
export { ScopeList } from './Developer/ScopeList/ScopeList.tsx';
export { ConsentHeader } from './Developer/ConsentHeader/ConsentHeader.tsx';
export { ConsentPanel } from './Developer/ConsentPanel/ConsentPanel.tsx';
export { ConsentDialog } from './Developer/ConsentDialog/ConsentDialog.tsx';
export { MethodBadge } from './Developer/MethodBadge/MethodBadge.tsx';
export { EndpointRow } from './Developer/EndpointRow/EndpointRow.tsx';
export { EndpointList } from './Developer/EndpointList/EndpointList.tsx';
export { ParamTable } from './Developer/ParamTable/ParamTable.tsx';
export { SchemaView } from './Developer/SchemaView/SchemaView.tsx';
export { EndpointDetail } from './Developer/EndpointDetail/EndpointDetail.tsx';
export { ApiReference } from './Developer/ApiReference/ApiReference.tsx';
export { ReferenceEntry } from './Developer/ReferenceEntry/ReferenceEntry.tsx';
export { HttpMessageView } from './Developer/HttpMessageView/HttpMessageView.tsx';
export { HttpExchange } from './Developer/HttpExchange/HttpExchange.tsx';
export { ConfigFields } from './ConfigFields/ConfigFields.tsx';
export { IssueList } from './IssueList/IssueList.tsx';
export { SandboxFrame } from './Sandbox/SandboxFrame/SandboxFrame.tsx';
export { sandboxAvailable } from './Sandbox/SandboxFrame/availability.ts';
export { PluginFrame } from './Plugins/PluginFrame/PluginFrame.tsx';
export { Scene3D } from './ThreeD/Scene3D/Scene3D.tsx';
export { AppModelBlock } from './Apps/AppModelBlock/AppModelBlock.tsx';
export { Scene3DFallback } from './ThreeD/Scene3DFallback/Scene3DFallback.tsx';
export { ModelViewer } from './ThreeD/ModelViewer/ModelViewer.tsx';
export { ModelStats } from './ThreeD/ModelStats/ModelStats.tsx';
export { ModelLoadProgress } from './ThreeD/ModelLoadProgress/ModelLoadProgress.tsx';
export { useScene3DPalette, type Scene3DPalette } from './ThreeD/lib/palette.ts';
export { MODEL_LIMITS } from './lib/gltf/prepare.ts';
export { ModelNotice } from './ThreeD/ModelNotice/ModelNotice.tsx';
export { Popout } from './Popout/Popout.tsx';
export { usePopout } from './Popout/handle.ts';
export { POPOUT_PRESETS, definePopoutPreset } from './Popout/presets.ts';
export { anchorFromPoint, anchorFromRect } from './Overlay/anchor.ts';
export { Modal } from './Modal/Modal.tsx';
export { modal, useModal, ModalPolicyError } from './Modal/api.ts';
export { WorkbenchNav } from './WorkbenchNav/WorkbenchNav.tsx';
export { ActionApprovalCard } from './Approval/ActionApprovalCard/ActionApprovalCard.tsx';
export { ApprovalCard } from './Approval/ApprovalCard/parts.ts';
export { PlanApprovalCard } from './Approval/PlanApprovalCard/PlanApprovalCard.tsx';
export { SourcesProgressCard } from './Research/SourcesProgressCard/SourcesProgressCard.tsx';
export { ApprovalQueueRow } from './Approval/ApprovalQueueRow/ApprovalQueueRow.tsx';
export { ApprovalBatchBar } from './Approval/ApprovalBatchBar/ApprovalBatchBar.tsx';
export { TrustPolicyEditor } from './Approval/TrustPolicyEditor/TrustPolicyEditor.tsx';
export { ApprovalRoutingEditor } from './Approval/ApprovalRoutingEditor/ApprovalRoutingEditor.tsx';
export { useApproval, approvalButtons, toRespondToApproval } from './Approval/useApproval.ts';
export { ApprovalProvider } from './Approval/ApprovalProvider.tsx';
export {
  useApprovalRegistry,
  APPROVAL_REGISTRY,
  extendApprovalRegistry,
  previewKindFor,
  riskLevelFor,
} from './Approval/registry.ts';
export { APPROVAL_PRESETS, defineApprovalPreset, pickApprovalPreset } from './Approval/presets.ts';
export { defineApprovalPreviewKind } from './Approval/previews/kinds.ts';
export { KeyValuePreview } from './Approval/previews/previews.tsx';
export type { CopyText } from './strings/copy-text.ts';
export { installRouterAdapter, type RouterAdapter } from './adapters/router.ts';
export { installKitBrand, type KitBrand, type KitWordmark } from './adapters/brand.ts';
export type { KitCopyCatalog, KitCopyKey, KitCopyParams } from './strings/keys.generated.ts';
export {
  activeLocale,
  installStringsAdapter,
  MissingStringsProviderError,
  StringsProvider,
  t,
  useCopy,
  useStrings,
  useT,
  type StringParams,
  type StringsAdapter,
  type StringsProviderProps,
  type TranslateFn,
} from './adapters/strings.ts';
export {
  readThemeTokens,
  ThemeTokensProvider,
  useThemeTokens,
  type ThemeTokensProviderProps,
} from './adapters/tokens.ts';
export type { CcColorToken, CcToken, ThemeTokens } from './theme/tokens.ts';
export { PageFrame } from './Sandbox/PageFrame/PageFrame.tsx';
export { ChatStrip } from './Code/ChatStrip/ChatStrip.tsx';
export { FolderGrid } from './FolderGrid/FolderGrid.tsx';
export { TagEye } from './TagEye/TagEye.tsx';
// @gen:ui-exports
