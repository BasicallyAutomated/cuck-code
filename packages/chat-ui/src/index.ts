/**
 * Public surface of the chat kit (@cuckcode/chat-ui): the conversation components moved out of @cuckcode/ui.
 * Their prop types stay in @cuckcode/ui's types.ts (one frozen contract); this package peer-depends on it.
 */
export { MessageFrame } from './MessageFrame/MessageFrame.tsx';
export { MessageGroup } from './MessageGroup/MessageGroup.tsx';
export { DaySeparator } from './DaySeparator/DaySeparator.tsx';
export { UnreadDivider } from './UnreadDivider/UnreadDivider.tsx';
export { TypingIndicator } from './TypingIndicator/TypingIndicator.tsx';
export { ReactionBar } from './ReactionBar/ReactionBar.tsx';
export { EmojiPicker } from './EmojiPicker/EmojiPicker.tsx';
export { ReplyPreview } from './ReplyPreview/ReplyPreview.tsx';
export { EditingBar } from './EditingBar/EditingBar.tsx';
export { QuotedMessage } from './QuotedMessage/QuotedMessage.tsx';
export { ThreadSummaryChip } from './ThreadSummaryChip/ThreadSummaryChip.tsx';
export { DeliveryStatus } from './DeliveryStatus/DeliveryStatus.tsx';
export { AudioPlayer } from './AudioPlayer/AudioPlayer.tsx';
export { VoiceRecorder } from './VoiceRecorder/VoiceRecorder.tsx';
export { VoiceBar } from './VoiceBar/VoiceBar.tsx';
export { startsMessageGroup } from './MessageGroup/grouping.ts';
export { ThinkingBlock } from './ThinkingBlock/ThinkingBlock.tsx';
export { ToolCallCard } from './ToolCallCard/ToolCallCard.tsx';
export { HandBackCard } from './HandBackCard/HandBackCard.tsx';
export type { HandBackCardPart, HandBackCardProps } from './HandBackCard/HandBackCard.tsx';
export { CitationChip } from './CitationChip/CitationChip.tsx';
export { SourceList } from './SourceList/SourceList.tsx';
export { BranchNavigator } from './BranchNavigator/BranchNavigator.tsx';
export { FeedbackButtons } from './FeedbackButtons/FeedbackButtons.tsx';
export { ModelPicker } from './ModelPicker/ModelPicker.tsx';
export { MessageActions } from './MessageActions/MessageActions.tsx';
export { DocumentCard } from './DocumentCard/DocumentCard.tsx';
export { AppCard } from './AppCard/AppCard.tsx';
export { PromptSuggest } from './PromptSuggest/PromptSuggest.tsx';
export { ContextMeter } from './ContextMeter/ContextMeter.tsx';
export { ModelTrail } from './ModelTrail/ModelTrail.tsx';
export type { ModelTrailPhrase, ModelTrailProps } from './ModelTrail/ModelTrail.tsx';
// The composer's one options menu and its Add menu's file picker (A2.40).
export { ComposerMenu } from './ComposerMenu/ComposerMenu.tsx';
export type {
  ComposerMenuAction,
  ComposerMenuChoice,
  ComposerMenuGroup,
  ComposerMenuItem,
  ComposerMenuOption,
  ComposerMenuProps,
  ComposerMenuSegmented,
  ComposerMenuSwitch,
} from './ComposerMenu/ComposerMenu.tsx';
export { pickFiles } from './ComposerMenu/pick-files.ts';
export type { PickFilesOptions } from './ComposerMenu/pick-files.ts';
export { applyPrompt, findSlashQuery, usePromptSuggest } from './PromptSuggest/prompt.ts';
export type { PromptSuggestOptions, SlashQuery } from './PromptSuggest/prompt.ts';
export type {
  CrewHandlers,
  CrewCheckKind,
  CrewChecksView,
  CrewMemberView,
  CrewSnapshot,
  MessagePage,
  PartActionResult,
  SessionSendRequest,
  SessionStreamEvent,
  SessionStreamHandlers,
  SessionTransport,
} from './adapters/session.ts';
// The crew (A2.6, A2.7, A2.33): the bar, the panel, the cards, the transcript beside the parent's.
export { CrewBar } from './CrewBar/CrewBar.tsx';
export type { CrewBarProps } from './CrewBar/CrewBar.tsx';
export { CrewPanel } from './CrewPanel/CrewPanel.tsx';
export type { CrewPanelProps } from './CrewPanel/CrewPanel.tsx';
export { CrewSplit, SubagentTranscript } from './CrewPanel/SubagentTranscript.tsx';
export type { SubagentTranscriptProps } from './CrewPanel/SubagentTranscript.tsx';
export { useCrew } from './CrewPanel/useCrew.ts';
export type { CrewCounts, CrewRow } from './CrewTree/crewTree.ts';
export { SubagentCard } from './SubagentCards/SubagentCard.tsx';
export type { SubagentCardProps } from './SubagentCards/SubagentCard.tsx';
export { SubagentStartedChip } from './SubagentCards/SubagentStartedChip.tsx';
export { SubagentResultCard } from './SubagentCards/SubagentResultCard.tsx';
export { renderCrewPart } from './SubagentCards/renderCrewPart.tsx';
// The coding agent from the phone (A2.38).
export { PhoneSession } from './PhoneSession/PhoneSession.tsx';
export type { PhoneSessionProps, PhoneView, PhoneViewSpec } from './PhoneSession/PhoneSession.tsx';
export { ProgressTimeline } from './PhoneSession/ProgressTimeline.tsx';
export type { ProgressTimelineProps } from './PhoneSession/ProgressTimeline.tsx';
export { PhoneApprovalCard } from './PhoneSession/PhoneApprovalCard.tsx';
export type { PhoneApprovalCardProps } from './PhoneSession/PhoneApprovalCard.tsx';
export { OneFileDiff } from './PhoneSession/OneFileDiff.tsx';
export type { OneFileDiffProps } from './PhoneSession/OneFileDiff.tsx';
export { ReadOnlyTerminal } from './PhoneSession/ReadOnlyTerminal.tsx';
export type { ReadOnlyTerminalProps } from './PhoneSession/ReadOnlyTerminal.tsx';
export { stepStatus, timelineOf, waitingCount } from './PhoneSession/timeline.ts';
export type { ReplyRowsOf, StepStatus, TimelineEntry } from './PhoneSession/timeline.ts';
// A reply in the order it happened: the one model the desk transcript and the phone timeline draw.
export { flowRowKey, flowRows, placesWords, replyFlowOf, replyRowKey } from './reply/flow.ts';
export type {
  FlowRow,
  FoldedItem,
  PlacedPart,
  ReplyFlowItem,
  ReplyFlowOptions,
  ReplyItem,
  ThinkingPart,
} from './reply/flow.ts';
// The one chat transcript engine (one-chat step 13): follows like the Chat tab, offers Jump to latest.
export { ChatTranscript } from './ChatTranscript/ChatTranscript.tsx';
export type { ChatTranscriptProps } from './ChatTranscript/ChatTranscript.tsx';
export { JumpToLatest } from './ChatTranscript/JumpToLatest.tsx';
export type { JumpToLatestProps } from './ChatTranscript/JumpToLatest.tsx';
export { useFollowing } from './ChatTranscript/use-following.ts';
