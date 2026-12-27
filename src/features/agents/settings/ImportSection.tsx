/**
 * Settings → Import conversations (capability `agents.import`, registered in ../feature.ts): what it does and a
 * button that opens the import dialog (../import/ImportDialog.tsx, its own lazy chunk: the flow and the preview
 * table load only when someone imports).
 */
import { lazy, Suspense, useRef, useState } from 'react';
import { useCopy } from '../../../copy/index.ts';
import { Button, SettingRow } from '@cuckcode/ui';

const ImportDialog = lazy(async () => ({ default: (await import('../import/ImportDialog.tsx')).ImportDialog }));

export function ImportSection() {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <SettingRow description={t('agents.import.description')}>
      <Button
        ref={opener}
        icon="import"
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('agents.import.open')}
      </Button>
      {open ? (
        <Suspense fallback={null}>
          <ImportDialog
            open
            onOpenChange={(next) => {
              setOpen(next);
              if (!next) opener.current?.focus();
            }}
          />
        </Suspense>
      ) : null}
    </SettingRow>
  );
}

export const Component = ImportSection;
