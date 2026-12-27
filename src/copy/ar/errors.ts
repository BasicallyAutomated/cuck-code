/** Arabic: src/copy/en/errors.ts translated (same keys). */
import type { errors as source } from '../en/errors.ts';
import type { Translation } from '../types.ts';

export const errors = {
  title: 'حدث خطأ ما',
  retry: 'إعادة المحاولة',
  details: 'التفاصيل',
  requestId: 'معرّف الطلب: {requestId}',
  code: {
    network: 'يبدو أنك غير متصل بالإنترنت. تحقّق من الاتصال وحاول مرة أخرى.',
    timeout: 'استغرق الطلب وقتًا طويلًا. حاول مرة أخرى.',
    unauthorized: 'انتهت صلاحية جلستك. سجّل الدخول مرة أخرى.',
    forbidden: 'ليس لديك صلاحية الوصول إلى هذا.',
    not_found: 'تعذّر العثور على هذا العنصر.',
    conflict: 'تغيّر هذا من مكان آخر. أعد التحميل وحاول مرة أخرى.',
    rate_limited: 'طلبات كثيرة جدًا. انتظر قليلًا وحاول مرة أخرى.',
    validation: 'بعض المعلومات غير صالحة.',
    server: 'واجه الخادم مشكلة. حاول مرة أخرى.',
    unavailable: 'الخدمة غير متاحة مؤقتًا.',
    stream_interrupted: 'انقطعت الاستجابة.',
    cancelled: 'أُلغي الطلب.',
    unknown: 'حدث خطأ غير متوقع.',
    limit_reached: 'لقد بلغت حد خطتك. قم بترقية خطتك للمتابعة.',
  },
} as const satisfies Translation<typeof source>;
