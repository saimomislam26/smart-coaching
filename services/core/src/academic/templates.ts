/**
 * Starter templates (task 2.4): the common Bangladesh structure, ready to import so a new center does not type it all in.
 * Importing is additive and idempotent — anything the center already has (same name) is kept as is and counted as "skipped".
 */
export interface Template {
  code: string; name: string; description: string;
  levels: string[];
  classes: { name: string; level: string; sort: number; code: string }[];
  groups: string[];
  subjects: string[];
  /** class name → subjects taught in it. `group` = only for that group (Science / Commerce / Humanities). */
  classSubjects: Record<string, { subject: string; group?: string }[]>;
}

const P = ['Bangla', 'English', 'Mathematics', 'Religion'];
const JUNIOR = [...P, 'General Science', 'Bangladesh & Global Studies', 'ICT'];
const lower = [...P, 'General Science', 'Bangladesh & Global Studies'];
const SEC_COMMON = ['Bangla', 'English', 'Mathematics', 'Religion', 'ICT'];
const SEC_GROUP: { subject: string; group: string }[] = [
  ...['Physics', 'Chemistry', 'Biology', 'Higher Mathematics'].map((subject) => ({ subject, group: 'Science' })),
  ...['Accounting', 'Business Organization & Management', 'Finance & Banking'].map((subject) => ({ subject, group: 'Commerce' })),
  ...['Economics', 'History', 'Civics', 'Geography'].map((subject) => ({ subject, group: 'Humanities' })),
];
const HSC_COMMON = ['Bangla', 'English', 'ICT'];
const HSC_GROUP: { subject: string; group: string }[] = [
  ...['Physics', 'Chemistry', 'Biology', 'Higher Mathematics'].map((subject) => ({ subject, group: 'Science' })),
  ...['Accounting', 'Business Organization & Management', 'Finance & Banking', 'Production Management & Marketing'].map((subject) => ({ subject, group: 'Commerce' })),
  ...['Economics', 'History', 'Civics', 'Geography', 'Logic'].map((subject) => ({ subject, group: 'Humanities' })),
];

const classes: Template['classes'] = [];
const classSubjects: Template['classSubjects'] = {};
for (let n = 1; n <= 12; n++) {
  const level = n <= 5 ? 'Primary' : n <= 8 ? 'Junior Secondary' : n <= 10 ? 'Secondary (SSC)' : 'Higher Secondary (HSC)';
  const name = `Class ${n}`;
  classes.push({ name, level, sort: n, code: `C${n}` });
  classSubjects[name] = n <= 2 ? P.map((subject) => ({ subject }))
    : n <= 5 ? lower.map((subject) => ({ subject }))
    : n <= 8 ? JUNIOR.map((subject) => ({ subject }))
    : n <= 10 ? [...SEC_COMMON.map((subject) => ({ subject })), ...SEC_GROUP]
    : [...HSC_COMMON.map((subject) => ({ subject })), ...HSC_GROUP];
}

const subjects = [...new Set(Object.values(classSubjects).flatMap((l) => l.map((x) => x.subject)))];

export const TEMPLATES: Template[] = [{
  code: 'nctb',
  name: 'Bangladesh school structure (NCTB, Class 1–12)',
  description: 'Four education levels, Class 1 to Class 12, the Science / Commerce / Humanities groups and the usual subjects for each class.',
  levels: ['Primary', 'Junior Secondary', 'Secondary (SSC)', 'Higher Secondary (HSC)'],
  classes, groups: ['Science', 'Commerce', 'Humanities'], subjects, classSubjects,
}];
export const templateOf = (code: string) => TEMPLATES.find((t) => t.code === code);
