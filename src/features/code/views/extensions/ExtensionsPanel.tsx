/**
 * The project's extensions (A5.1, A5.2, A5.6): its skills (project, organisation and personal), its hooks (run in its
 * sandbox; an imported one stays off until reviewed) and its tool library (agent-written tools a person kept). Each
 * section reads its own query and renders its four states; the server decides every right, the sections only hide
 * what the caller may not do.
 */
import { useCopy } from '../../../../copy/index.ts';
import { ScrollArea, Stack, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { HooksSection } from './HooksSection.tsx';
import { LibrarySection } from './LibrarySection.tsx';
import { SkillsSection } from './SkillsSection.tsx';

export function ExtensionsPanel() {
  const t = useCopy();
  const { project } = useWorkspace();
  return (
    <ScrollArea label={t('code.extensions.label')} focusable>
      <Stack gap="4" padding="3">
        <Text tone="muted">{t('code.extensions.intro')}</Text>
        <SkillsSection projectId={project.id} />
        <HooksSection projectId={project.id} />
        <LibrarySection projectId={project.id} />
      </Stack>
    </ScrollArea>
  );
}
