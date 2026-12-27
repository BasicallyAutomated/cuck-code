/**
 * The Documents panel's content (A2b.2): the project's brief, plan, decision log and "where I left off" handoff, each
 * with its version, who wrote it (a session or a person) and when. A person edits one into a new version.
 * Presentational: ./DocumentsView.tsx fetches and saves. Four states through StateView.
 */
import { useState } from 'react';
import type { ProjectDocumentKind, ProjectDocuments, ProjectDocumentSummary } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  Badge,
  Button,
  Inline,
  MetaLine,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  TextArea,
  type AsyncState,
} from '@cuckcode/ui';

export interface DocumentsContentProps {
  readonly state: AsyncState<ProjectDocuments>;
  /** The full text of a document to edit (the list holds an excerpt only). */
  readonly loadBody: (kind: ProjectDocumentKind) => Promise<string>;
  readonly saving: ProjectDocumentKind | null;
  readonly onSave: (kind: ProjectDocumentKind, body: string, baseVersion: number | null) => void;
}

function DocumentSection({
  doc,
  canEdit,
  saving,
  loadBody,
  onSave,
}: {
  readonly doc: ProjectDocumentSummary;
  readonly canEdit: boolean;
  readonly saving: boolean;
  readonly loadBody: DocumentsContentProps['loadBody'];
  readonly onSave: DocumentsContentProps['onSave'];
}) {
  const t = useCopy();
  const [draft, setDraft] = useState<string | null>(null);
  const current = doc.current;
  return (
    <SettingsSection
      id={`code-doc-${doc.kind}`}
      title={t(`code.projectDocs.kind.${doc.kind}`)}
      description={t(`code.projectDocs.help.${doc.kind}`)}
    >
      <Stack gap="2">
        {current === null ? (
          <Text tone="muted">{t('code.projectDocs.notWritten')}</Text>
        ) : (
          <>
            <Inline gap="2" wrap>
              <Badge tone="neutral">{t('code.projectDocs.version', { version: current.version })}</Badge>
              <Badge tone={current.authorKind === 'agent' ? 'accent' : 'neutral'}>
                {t(`code.projectDocs.author.${current.authorKind}`)}
              </Badge>
            </Inline>
            <MetaLine items={[{ id: 'at', label: t('code.projectDocs.writtenAt'), time: current.createdAt }]} />
          </>
        )}
        {draft === null ? (
          <>
            {doc.excerpt === '' ? null : <Text>{doc.excerpt}</Text>}
            {canEdit ? (
              <div>
                <Button
                  variant="secondary"
                  icon="edit"
                  onClick={() => {
                    void loadBody(doc.kind).then(setDraft);
                  }}
                >
                  {t(current === null ? 'code.projectDocs.write' : 'code.projectDocs.edit')}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <TextArea
              id={`code-doc-${doc.kind}-text`}
              label={t(`code.projectDocs.kind.${doc.kind}`)}
              hideLabel
              mono
              rows={10}
              value={draft}
              onChange={setDraft}
            />
            <Inline gap="2" wrap>
              <Button
                variant="primary"
                loading={saving}
                disabled={draft.trim() === ''}
                onClick={() => {
                  onSave(doc.kind, draft, current?.version ?? null);
                  setDraft(null);
                }}
              >
                {t('code.projectDocs.save')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setDraft(null);
                }}
              >
                {t('code.projectDocs.cancel')}
              </Button>
            </Inline>
          </>
        )}
      </Stack>
    </SettingsSection>
  );
}

export function DocumentsContent({ state, loadBody, saving, onSave }: DocumentsContentProps) {
  const t = useCopy();
  // Nothing written yet is the empty state; a person who may edit can start writing from it.
  const [started, setStarted] = useState(false);
  const canEdit = state.status === 'success' && state.data.canEdit;
  return (
    <StateView<ProjectDocuments>
      state={state}
      label={t('code.projectDocs.label')}
      errorTitle={t('code.projectDocs.unavailable')}
      isEmpty={(data) => !started && data.documents.every((doc) => doc.current === null)}
      empty={{
        illustration: 'empty',
        title: t('code.projectDocs.emptyTitle'),
        description: t('code.projectDocs.emptyHelp'),
        ...(canEdit
          ? {
              action: (
                <Button
                  variant="secondary"
                  icon="edit"
                  onClick={() => {
                    setStarted(true);
                  }}
                >
                  {t('code.projectDocs.start')}
                </Button>
              ),
            }
          : {}),
      }}
    >
      {(data) => (
        <ScrollArea label={t('code.projectDocs.label')} focusable>
          <Stack gap="4">
            <Text tone="muted">{t('code.projectDocs.intro')}</Text>
            {data.documents.map((doc) => (
              <DocumentSection
                key={doc.kind}
                doc={doc}
                canEdit={data.canEdit}
                saving={saving === doc.kind}
                loadBody={loadBody}
                onSave={onSave}
              />
            ))}
          </Stack>
        </ScrollArea>
      )}
    </StateView>
  );
}
