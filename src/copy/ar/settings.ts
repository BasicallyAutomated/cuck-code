/** Arabic: src/copy/en/settings.ts translated (same keys). */
import type { settings as source } from '../en/settings.ts';
import type { Translation } from '../types.ts';

export const settings = {
  profile: {
    picture: 'صورة {name}',
  },
  appearance: {
    title: 'المظهر',
    description: 'يُحفظ على هذا الجهاز فقط.',
    theme: {
      label: 'السمة',
      description: 'طابِق إعدادات نظامك، أو استخدم دائمًا السمة الفاتحة أو الداكنة.',
      system: 'النظام',
      light: 'فاتحة',
      dark: 'داكنة',
    },
    zoom: {
      label: 'التكبير',
      description: 'كبّر كل شيء في التطبيق أو صغّره.',
      level: '{percent}%',
      browser: 'استخدم تكبير المتصفح لتكبير كل شيء أو تصغيره.',
      browserTouch: 'قرّب بإصبعين للتكبير، أو غيّر حجم النص من إعدادات المتصفح.',
      shortcuts: 'اختصارات لوحة المفاتيح',
      separator: '·',
    },
  },
  account: {
    label: 'إعدادات الحساب',
    errorTitle: 'تعذّر تحميل إعداداتك',
    saveFailed: 'لم يُحفظ التغيير',
  },
  general: {
    title: 'عام',
    sendOnEnter: {
      label: 'الإرسال بمفتاح Enter',
      description: 'عند الإيقاف، يضيف Enter سطرًا جديدًا ويُرسَل النص بزر الإرسال.',
    },
    showTimestamps: {
      label: 'إظهار الأوقات',
      description: 'إظهار الوقت بجانب كل رسالة.',
    },
    compactMessages: {
      label: 'رسائل مضغوطة',
      description: 'تقليل المسافة بين الرسائل.',
    },
  },
  notifications: {
    title: 'الإشعارات',
    desktop: {
      label: 'إشعارات سطح المكتب',
      description: 'تلقَّ إشعارًا عند اكتمال الرد بينما يعمل التطبيق في الخلفية.',
    },
    sound: {
      label: 'صوت الإشعار',
      description: 'تشغيل صوت مع كل إشعار.',
    },
  },
  dataPrivacy: {
    title: 'البيانات والخصوصية',
    saveHistory: {
      label: 'حفظ سجل المحادثات',
      description: 'احتفظ بمحادثاتك لتتمكن من العودة إليها.',
    },
    shareUsageData: {
      label: 'مشاركة بيانات الاستخدام',
      description: 'أرسل إحصاءات استخدام مجهولة الهوية للمساعدة في تحسين {appName}.',
    },
  },
  about: {
    title: 'حول',
    name: '{appName}',
    version: 'الإصدار {version}',
    build: 'البنية {build}',
  },
} as const satisfies Translation<typeof source>;
