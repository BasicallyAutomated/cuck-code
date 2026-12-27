/**
 * /code?import=new (the form) and /code?import=<job id> (the job, live, with each project's report and "Import again"):
 * legacy project import (A2d.1, A2d.5, A2d.7, A2d.8). A
 * started job replaces the form in the URL, so a reload or a shared link comes back to its progress. Above the form,
 * the one "Import from other harness" entry (./HarnessImportDialog.tsx: Claude Code's transfer at
 * /code?import=claude, or a Codex or OpenCode project as an import job).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Callout, Inline, Stack, Text } from '@cuckcode/ui';
import type { CodeImportJob } from '../../../../api/contract/index.ts';
import { paths } from '../../../../app/route-paths.ts';
import { ShellPage } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  CODE_IMPORT_CLAUDE,
  CODE_IMPORT_NEW,
  CODE_IMPORT_PARAM,
  CODE_PROJECT_PARAM,
  CODE_SESSION_PARAM,
} from '../../params.ts';
import { TransferForm } from '../claude-transfer/TransferForm.tsx';
import { CODE_PROJECTS_QUERY_KEY } from '../../queries.ts';
import styles from '../../code.module.css';
import { chatPath } from '../chats/paths.ts';
import { importKey } from './import-queries.ts';
import { HarnessImportDialog } from './HarnessImportDialog.tsx';
import { ImportForm } from './ImportForm.tsx';
import { ImportJobView } from './ImportJobView.tsx';

const to = (param: string, value: string) => `${paths.route('code')}?${param}=${encodeURIComponent(value)}`;

export function ImportPage({ importId }: { readonly importId: string }) {
  const t = useCopy();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [harnessOpen, setHarnessOpen] = useState(false);
  const started = (job: CodeImportJob) => {
    client.setQueryData(importKey(job.id), job);
    void client.invalidateQueries({ queryKey: CODE_PROJECTS_QUERY_KEY });
    void navigate(to(CODE_IMPORT_PARAM, job.id), { replace: true });
  };
  const back = (
    <Button
      variant="ghost"
      icon="arrowLeft"
      onClick={() => {
        void navigate(paths.route('code'));
      }}
    >
      {t('code.imports.back')}
    </Button>
  );
  return (
    <ShellPage
      title={importId === CODE_IMPORT_CLAUDE ? t('code.claudeTransfer.title') : t('code.imports.title')}
      actions={back}
    >
      <div className={styles['content']}>
        {importId === CODE_IMPORT_CLAUDE ? (
          <TransferForm
            onOpenProject={(projectId) => {
              void navigate(to(CODE_PROJECT_PARAM, projectId));
            }}
          />
        ) : importId === CODE_IMPORT_NEW ? (
          <Stack gap="4">
            <Callout tone="accent" icon="transfer" title={t('code.imports.harnessImport.open')}>
              <Stack gap="2">
                <Text size="sm">{t('code.imports.harnessImport.description')}</Text>
                <Inline gap="2">
                  <Button
                    variant="secondary"
                    icon="arrowRight"
                    onClick={() => {
                      setHarnessOpen(true);
                    }}
                  >
                    {t('code.imports.harnessImport.open')}
                  </Button>
                </Inline>
              </Stack>
            </Callout>
            <HarnessImportDialog
              open={harnessOpen}
              onOpenChange={setHarnessOpen}
              onClaude={() => {
                setHarnessOpen(false);
                void navigate(to(CODE_IMPORT_PARAM, CODE_IMPORT_CLAUDE));
              }}
              onStarted={(job) => {
                setHarnessOpen(false);
                started(job);
              }}
              onOpenChat={(sessionId) => {
                setHarnessOpen(false);
                void navigate(chatPath(sessionId));
              }}
            />
            <ImportForm onStarted={started} />
          </Stack>
        ) : (
          <ImportJobView
            importId={importId}
            onOpenProject={(projectId) => {
              void navigate(to(CODE_PROJECT_PARAM, projectId));
            }}
            onOpenSession={(projectId, sessionId) => {
              void navigate(
                `${to(CODE_PROJECT_PARAM, projectId)}&${CODE_SESSION_PARAM}=${encodeURIComponent(sessionId)}`,
              );
            }}
            onStarted={(job) => {
              client.setQueryData(importKey(job.id), job);
              void navigate(to(CODE_IMPORT_PARAM, job.id));
            }}
          />
        )}
      </div>
    </ShellPage>
  );
}
