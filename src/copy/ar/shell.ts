/** Arabic: src/copy/en/shell.ts translated (same keys). */
import type { shell as source } from '../en/shell.ts';
import type { Translation } from '../types.ts';

export const shell = {
  skipToContent: 'تخطَّ إلى المحتوى الرئيسي',
  primaryNav: 'التنقل الرئيسي',
  routes: {
    chat: 'الدردشة',
    lab: 'المختبر',
    // @gen:route-titles
    settings: 'الإعدادات',
    gallery: 'معرض المكوّنات',
  },
  pageTitle: '{page} – {appName}',
  navMore: {
    label: 'المزيد',
    title: 'وجهات أخرى',
  },
  commands: {
    goTo: 'الانتقال إلى {page}',
  },
  sidebar: {
    toggle: 'إظهار الشريط الجانبي أو إخفاؤه',
    open: 'فتح الشريط الجانبي',
  },
  account: {
    navLabel: 'الملف الشخصي',
    open: 'الملف الشخصي والإعدادات',
    openNamed: '{name}: الملف الشخصي والإعدادات',
  },
  back: 'رجوع',
  loadingPage: 'جارٍ تحميل الصفحة',
  notFound: {
    title: 'الصفحة غير موجودة',
    heading: 'هذه الصفحة غير موجودة',
    description: 'ربما كُتب العنوان بشكل خاطئ، أو نُقلت الصفحة.',
    action: 'الانتقال إلى {page}',
  },
  pageError: {
    title: 'تعذّر عرض هذه الصفحة',
  },
  appError: {
    title: 'واجه {appName} مشكلة',
    description: 'عادةً ما تُحل المشكلة بإعادة التحميل.',
    reload: 'إعادة التحميل',
  },
  collection: {
    loadMore: 'تحميل المزيد',
    end: 'وصلت إلى نهاية القائمة.',
    loadMoreFailed: 'تعذّر تحميل المزيد من العناصر',
  },
  boot: {
    noscript: 'يحتاج {appName} إلى JavaScript ليعمل.',
    failed: 'تعذّر تشغيل {appName}. أعد التحميل للمحاولة مرة أخرى.',
  },
  palette: {
    label: 'لوحة الأوامر',
    placeholder: 'ابحث أو انتقل إلى…',
    navLabel: 'بحث',
    open: 'البحث والأوامر',
    groups: {
      goTo: 'الانتقال إلى',
      actions: 'الإجراءات',
    },
    actions: {
      newChat: 'دردشة جديدة',
      themeDark: 'التبديل إلى السمة الداكنة',
      themeLight: 'التبديل إلى السمة الفاتحة',
      settings: 'فتح الإعدادات',
      shortcuts: 'عرض اختصارات لوحة المفاتيح',
    },
    keywords: {
      newChat: 'محادثة بدء كتابة رسالة',
      theme: 'مظهر داكن فاتح وضع لون ألوان',
      settings: 'تفضيلات خيارات حساب ملف شخصي',
      shortcuts: 'مفاتيح لوحة اختصارات مساعدة',
    },
    sources: {
      conversations: 'المحادثات',
    },
  },
  shortcuts: {
    title: 'اختصارات لوحة المفاتيح',
    description: 'تعمل الاختصارات في أي مكان في {appName} ما لم تكن تكتب في حقل.',
    listLabel: 'اختصارات لوحة المفاتيح',
    or: 'أو',
    names: {
      palette: 'فتح لوحة الأوامر',
      help: 'عرض اختصارات لوحة المفاتيح',
      zoomIn: 'تكبير',
      zoomOut: 'تصغير',
      zoomReset: 'إعادة تعيين التكبير',
    },
  },
  notifications: {
    title: 'الإشعارات',
    navLabel: 'النشاط',
    open: 'الإشعارات',
    openRail: 'النشاط والإشعارات',
    listLabel: 'الإشعارات',
    regionLabel: 'الإشعارات',
    errorTitle: 'تعذّر تحميل إشعاراتك',
    empty: {
      title: 'لا جديد لديك',
      description: 'ستظهر هنا الإشارات والردود والرسائل الجديدة.',
    },
    markAllRead: 'تعليم الكل كمقروء',
    markFailed: 'تعذّر تعليم الإشعارات كمقروءة',
    arrived: 'إشعار جديد: {title}',
    unreadCount: {
      one: 'إشعار واحد غير مقروء ({count})',
      other: 'الإشعارات غير المقروءة: {count}',
    },
    settings: {
      title: 'إشعارات النظام',
      label: 'إظهار إشعارات النظام',
      description: 'على هذا الجهاز، أظهر الإشعارات الجديدة خارج {appName} أثناء عمله في الخلفية.',
      denied: 'الإشعارات محظورة لـ {appName}. اسمح بها من إعدادات المتصفح أو النظام، ثم حاول مرة أخرى.',
      unsupported: 'إشعارات النظام غير متاحة هنا.',
      requestFailed: 'لم يُسمح بالإشعارات',
    },
  },
  update: {
    ready: 'يتوفر إصدار جديد',
    reload: 'إعادة التحميل',
  },
} as const satisfies Translation<typeof source>;
