import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallerIdentity } from './CallerIdentity.tsx';

afterEach(cleanup);

const SAM = { id: 'sam', name: t('gallery.calls.callTile.sam') };
const ADA = { id: 'ada', name: t('gallery.calls.callTile.ada') };

describe('CallerIdentity', () => {
  it('one person: their avatar, the title and the detail', () => {
    render(<CallerIdentity title={SAM.name} people={[SAM]} detail={t('gallery.calls.callerIdentity.detail')} />);
    expect(screen.getByRole('img', { name: SAM.name })).toBeInTheDocument();
    expect(screen.getByText(t('gallery.calls.callerIdentity.detail'))).toBeInTheDocument();
  });

  it('a group: the avatars together, named as the participants', () => {
    render(<CallerIdentity title={t('gallery.calls.callerIdentity.group')} people={[SAM, ADA]} size="lg" />);
    expect(screen.getByText(t('gallery.calls.callerIdentity.group'))).toBeInTheDocument();
    expect(screen.getByRole('img', { name: new RegExp(t('ui.call.participants')) })).toBeInTheDocument();
  });
});
