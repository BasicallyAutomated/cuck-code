/** The temporary-chat banner (chat.temporary): on the new-chat page while the toggle is on, and in the conversation. */
import { useCopy } from '../../../copy/index.ts';
import { Banner } from '@cuckcode/ui';

export function TemporaryBanner({ starting = false }: { readonly starting?: boolean }) {
  const t = useCopy();
  return (
    <Banner
      tone="neutral"
      icon="temporary"
      title={t('chat.agent.temporary.bannerTitle')}
      description={starting ? t('chat.agent.temporary.bannerOn') : t('chat.agent.temporary.banner')}
    />
  );
}
