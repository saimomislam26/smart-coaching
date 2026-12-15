import Ajv from 'ajv';

const ajv = new Ajv({ allErrors: true, useDefaults: false, strict: false });

/** JSON schemas for every tenant setting key. Unknown keys are rejected. */
export const SETTING_SCHEMAS: Record<string, object> = {
  'enrollment.rules': {
    type: 'object', additionalProperties: false, required: ['approval_required'],
    properties: {
      approval_required: { const: true },                     // product decision: approval is mandatory for every center
      allow_waitlist: { type: 'boolean' },
      max_batches_per_student: { type: 'integer', minimum: 1, maximum: 20 },
    },
  },
  'fees.defaults': {
    type: 'object', additionalProperties: false, required: ['currency', 'due_day'],
    properties: {
      currency: { const: 'BDT' },
      due_day: { type: 'integer', minimum: 1, maximum: 28 },
      late_fee_percent: { type: 'number', minimum: 0, maximum: 100 },
      grace_days: { type: 'integer', minimum: 0, maximum: 60 },
    },
  },
  'attendance.rules': {
    type: 'object', additionalProperties: false,
    properties: {
      late_after_minutes: { type: 'integer', minimum: 0, maximum: 120 },
      lock_after_hours: { type: 'integer', minimum: 1, maximum: 720 },
      notify_guardian_on_absence: { type: 'boolean' },
      low_attendance_percent: { type: 'integer', minimum: 1, maximum: 100 },     // guardians are told when a student's attendance falls below this
      low_attendance_min_classes: { type: 'integer', minimum: 1, maximum: 60 },   // ...counted over at least this many classes in the last 30 days
    },
  },
  'notifications.preferences': {
    type: 'object', additionalProperties: false,
    properties: { sms: { type: 'boolean' }, email: { type: 'boolean' }, in_app: { type: 'boolean' }, class_changes: { type: 'boolean' }, announcements: { type: 'boolean' }, absence_alerts: { type: 'boolean' }, fee_reminders: { type: 'boolean' } },
  },
  // Who is told about the plan (ending soon / ended / usage almost full). Role keys of system roles (e.g. "owner") or ids of custom roles. Owner only.
  'notifications.plan_alerts': {
    type: 'object', additionalProperties: false,
    properties: { roles: { type: 'array', maxItems: 20, uniqueItems: true, items: { type: 'string', minLength: 1, maxLength: 60 } } },
  },
  'features.flags': {
    type: 'object', additionalProperties: false,
    properties: { multi_branch: { type: 'boolean' }, online_classes: { type: 'boolean' }, guardian_portal: { type: 'boolean' }, exams: { type: 'boolean' }, batches: { type: 'boolean' }, subject_based_fees: { type: 'boolean' } },
  },
  'grading.scale': {
    type: 'array', maxItems: 20,
    items: { type: 'object', additionalProperties: false, required: ['grade', 'min_percent'], properties: { grade: { type: 'string', maxLength: 4 }, min_percent: { type: 'number', minimum: 0, maximum: 100 }, point: { type: 'number', minimum: 0, maximum: 5 } } },
  },
  'branding.theme': {
    type: 'object', additionalProperties: false,
    properties: { primary_color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, tagline: { type: 'string', maxLength: 120 } },
  },
  'numbering.formats': {
    type: 'object', additionalProperties: false,
    properties: { student_id: { type: 'string', maxLength: 40 }, invoice: { type: 'string', maxLength: 40 }, receipt: { type: 'string', maxLength: 40 } },
  },
};

const validators = Object.fromEntries(Object.entries(SETTING_SCHEMAS).map(([k, s]) => [k, ajv.compile(s)]));

/** Settings only the center owner may see or change (staff do not need to know about plans). */
export const OWNER_ONLY_SETTINGS = ['notifications.plan_alerts'];
export const isSettingKey = (k: string) => k in SETTING_SCHEMAS;

/** Returns human-readable problems, or [] when the value is valid. */
export function validateSetting(key: string, value: unknown): string[] {
  const v = validators[key];
  if (!v(value)) return (v.errors ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message}`);
  return [];
}

export type FlagInput = { tenant_type: 'coaching_center' | 'solo_tutor'; business_models: string[] };

/** Registration variants: a solo tutor gets a lean feature set; business models switch features on. */
export function defaultFlags(i: FlagInput) {
  const solo = i.tenant_type === 'solo_tutor';
  const has = (m: string) => i.business_models.includes(m);
  return {
    multi_branch: !solo && has('multi_branch'),
    online_classes: has('online') || has('hybrid'),
    guardian_portal: true,
    exams: !solo,
    batches: !has('subject_based') || has('hybrid') || has('class_based'),
    subject_based_fees: has('subject_based') || has('hybrid'),
  };
}

export function defaultSettings(i: FlagInput): Record<string, unknown> {
  return {
    'enrollment.rules': { approval_required: true, allow_waitlist: true },
    'fees.defaults': { currency: 'BDT', due_day: 10, late_fee_percent: 0, grace_days: 3 },
    'attendance.rules': { late_after_minutes: 10, lock_after_hours: 48, notify_guardian_on_absence: true, low_attendance_percent: 75, low_attendance_min_classes: 5 },
    'notifications.preferences': { sms: true, email: true, in_app: true, class_changes: true, announcements: true, absence_alerts: true, fee_reminders: true },
    'notifications.plan_alerts': { roles: ['owner'] },
    'features.flags': defaultFlags(i),
    'numbering.formats': { student_id: 'STU-{YYYY}-{SEQ:4}', invoice: 'INV-{YYYYMM}-{SEQ:5}', receipt: 'RCT-{YYYYMM}-{SEQ:5}' },
  };
}
