/** Arabic: src/copy/en/platform.ts, partly translated (the language setting and the shell's tour). */
import type { platform as source } from '../en/platform.ts';
import type { Translation } from '../types.ts';

export const platform = {
  language: {
    title: 'اللغة',
    description: 'لغة التطبيق وطريقة كتابة التواريخ والأرقام.',
    label: 'اللغة',
    note: 'يُعاد تحميل التطبيق باللغة التي تختارها.',
    system: 'لغة النظام',
    names: {
      en: 'English',
      de: 'Deutsch',
      ar: 'العربية',
    },
  },
  tours: {
    label: 'جولة ترحيبية',
    shell: {
      nav: { title: 'علاماتك', body: 'كل ما في {appName} على بعد علامة واحدة. اختر علامة للانتقال إليها.' },
      search: { title: 'اعثر على أي شيء', body: 'ابحث في المحادثات وانتقل إلى أي صفحة أو أمر من هنا.' },
      notifications: { title: 'ابقَ على اطلاع', body: 'تتجمع هنا الإشارات والردود والتحديثات.' },
      account: { title: 'حسابك', body: 'ملفك الشخصي وإعداداتك وخطتك خلف صورتك.' },
    },
  },
} as const satisfies Translation<typeof source>;
