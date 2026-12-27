/**
 * Project settings › Files lent to each lane (`settings.laneSeedFiles`): gitignored files and folders a new lane's
 * worktree lacks, one glob per line (`.env*`, `generated/client`). The server lends only what git ignores, as links,
 * so none can enter a lane's diff (server/features/lanes/seed-files.ts). Empty: nothing is lent.
 */
import { useCopy } from '../../../../copy/index.ts';
import { TextArea } from '@cuckcode/ui';

export function LaneSeedFilesField({
  value,
  onChange,
}: {
  /** The field's text, one glob per line. */
  readonly value: string;
  readonly onChange: (text: string) => void;
}) {
  const t = useCopy();
  return (
    <TextArea
      id="code-settings-lane-seed-files"
      label={t('code.settings.laneSeedFiles')}
      description={t('code.settings.laneSeedFilesDescription')}
      placeholder={t('code.settings.laneSeedFilesPlaceholder')}
      value={value}
      onChange={onChange}
      rows={3}
      mono
    />
  );
}
