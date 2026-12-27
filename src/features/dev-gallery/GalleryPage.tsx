/**
 * /__gallery — every UI-library component in each of its states (dev and e2e builds only; the route is not
 * registered in production). It is the visual-regression baseline and an accessibility scan target, so
 * everything here goes through the library exactly like product code. `?tune` adds the design tuning panel
 * (tune/TunePanel.tsx).
 */
import { t } from '../../copy/index.ts';
import { Heading, Inline, SegmentedControl, Stack, Text } from '@cuckcode/ui';
import { AccountSection } from './sections/account.tsx';
import { ChatKitSection } from './sections/chat-kit.tsx';
import { ActionsSection, ComposerSection } from './sections/actions.tsx';
import { AssistantPartsSection } from './sections/assistant-parts.tsx';
import { ContentSection, IconsSection, IllustrationsSection, TypographySection } from './sections/content.tsx';
import { DashboardsSection, WidgetsSection } from './sections/dashboards.tsx';
import { DataFeedbackSection } from './sections/data-feedback.tsx';
import { EssentialsSection } from './sections/essentials.tsx';
import { FilesPeopleSection } from './sections/files-people.tsx';
import { EditorSection } from './sections/editor.tsx';
import { FormsSection } from './sections/forms.tsx';
import { InputsSection } from './sections/inputs.tsx';
import { LayoutSection, SettingsGallerySection } from './sections/layout.tsx';
import { CodeSection, ListsSection } from './sections/lists.tsx';
import { NavigationSection } from './sections/navigation.tsx';
import { FeedbackSection, OverlaysSection } from './sections/overlays.tsx';
import { OverlaysNavigationSection } from './sections/overlays-navigation.tsx';
import { ScheduleSection } from './sections/schedule.tsx';
import { StatesSection } from './sections/states.tsx';
import { ColorSection } from './sections/color.tsx';
import { ChatCanvasSection } from './sections/chat-canvas.tsx';
import { VoiceModeSection } from './sections/voice-mode.tsx';
import { CallsSection } from './sections/calls.tsx';
import { ImageStudioSection } from './sections/image-studio.tsx';
import { ImageEditingSection } from './sections/image-editing.tsx';
import { MascotSection } from './sections/mascot.tsx';
import { CollaborationSection } from './sections/collaboration.tsx';
import { CardsSection } from './sections/cards.tsx';
import { BillingSection } from './sections/billing.tsx';
import { PlatformSection } from './sections/platform.tsx';
import { AppsSection } from './sections/apps.tsx';
import { BrandColorsSection } from './sections/brand-colors.tsx';
import { BrandAccentsSection } from './sections/brand-accents.tsx';
import { BrandTonesSection } from './sections/brand-tones.tsx';
import { BrandUiColorsSection } from './sections/brand-ui-colors.tsx';
import { BrandPalettesSection } from './sections/brand-palettes.tsx';
import { BrandTypeSection } from './sections/brand-type.tsx';
import { BrandShapeSection } from './sections/brand-shape.tsx';
import { BrandMotionSection } from './sections/brand-motion.tsx';
import { BrandLogoSection } from './sections/brand-logo.tsx';
import { AgentsSection } from './sections/agents.tsx';
import { HelpSection } from './sections/help.tsx';
import { PersonalizeSection } from './sections/personalize.tsx';
import { SecuritySection } from './sections/security.tsx';
import { PrivacySection } from './sections/privacy.tsx';
import { ModerationSection } from './sections/moderation.tsx';
import { ReachSection } from './sections/reach.tsx';
import { AccessSection } from './sections/access.tsx';
import { CodingEditorSection } from './sections/coding-editor.tsx';
import { CodingTerminalSection } from './sections/coding-terminal.tsx';
import { CodingFilesSection } from './sections/coding-files.tsx';
import { CodingChromeSection } from './sections/coding-chrome.tsx';
import { CodingPartsSection } from './sections/coding-parts.tsx';
import { CodingWorkspaceSection } from './sections/coding-workspace.tsx';
import { RichTextSection } from './sections/rich-text.tsx';
import { ExportSection } from './sections/export.tsx';
import { FinanceSection } from './sections/finance.tsx';
import { DevelopersSection } from './sections/developers.tsx';
import { PluginsSection } from './sections/plugins.tsx';
import { ThreeDSection } from './sections/three-d.tsx';
import { OverlayPlaygroundSection } from './sections/overlay-playground.tsx';
import { ApprovalsSection } from './sections/approvals.tsx';
// @gen:section-imports
import { useGalleryTheme, type GalleryTheme } from './theme.ts';
import { GalleryTuner } from './tune/TunePanel.tsx';
import styles from './gallery.module.css';

export function GalleryPage() {
  const [theme, setTheme] = useGalleryTheme();
  return (
    <div className={styles['page']} data-gallery="">
      <Stack gap="3">
        <Heading level={1} tabIndex={-1}>
          {t('gallery.title')}
        </Heading>
        <Text as="p" tone="muted">
          {t('gallery.intro')}
        </Text>
        <Inline gap="3" wrap aria-label={t('gallery.toolbar.label')} role="group">
          <Text size="sm" weight="medium">
            {t('gallery.toolbar.theme')}
          </Text>
          <SegmentedControl<GalleryTheme>
            label={t('gallery.toolbar.theme')}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: t('gallery.toolbar.themeSystem'), icon: 'monitor' },
              { value: 'light', label: t('gallery.toolbar.themeLight'), icon: 'sun' },
              { value: 'dark', label: t('gallery.toolbar.themeDark'), icon: 'moon' },
            ]}
          />
          <GalleryTuner theme={theme} onThemeChange={setTheme} />
        </Inline>
      </Stack>
      <ActionsSection />
      <ComposerSection />
      <NavigationSection />
      <TypographySection />
      <ContentSection />
      <IconsSection />
      <IllustrationsSection />
      <StatesSection />
      <FormsSection />
      <InputsSection />
      <OverlaysSection />
      <FeedbackSection />
      <OverlaysNavigationSection />
      <ListsSection />
      <CodeSection />
      <DashboardsSection />
      <WidgetsSection />
      <AccountSection />
      <LayoutSection />
      <SettingsGallerySection />
      <ChatKitSection />
      <DataFeedbackSection />
      <AssistantPartsSection />
      <EssentialsSection />
      <FilesPeopleSection />
      <ColorSection />
      <EditorSection />
      <ScheduleSection />
      <ChatCanvasSection />
      <VoiceModeSection />
      <CallsSection />
      <ImageStudioSection />
      <ImageEditingSection />
      <MascotSection />
      <CollaborationSection />
      <CardsSection />
      <BillingSection />
      <PlatformSection />
      <AppsSection />
      <BrandColorsSection />
      <BrandAccentsSection />
      <BrandTonesSection />
      <BrandUiColorsSection />
      <BrandPalettesSection />
      <BrandTypeSection />
      <BrandShapeSection />
      <BrandMotionSection />
      <BrandLogoSection />
      <AgentsSection />
      <HelpSection />
      <PersonalizeSection />
      <SecuritySection />
      <PrivacySection />
      <ModerationSection />
      <ReachSection />
      <AccessSection />
      <CodingEditorSection />
      <CodingTerminalSection />
      <CodingFilesSection />
      <CodingChromeSection />
      <CodingPartsSection />
      <CodingWorkspaceSection />
      <RichTextSection />
      <ExportSection />
      <FinanceSection />
      <DevelopersSection />
      <PluginsSection />
      <ThreeDSection />
      <OverlayPlaygroundSection />
      <ApprovalsSection />
      {/* @gen:sections */}
    </div>
  );
}
