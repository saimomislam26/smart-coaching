// Permission catalog + system roles. Keys are `module.resource.action`.
// Seeded idempotently at startup (seed.ts); tenants get copies of tenant-level roles (task 1.8).

type Spec = Record<string, Record<string, string[]>>; // module -> resource -> actions
const SPEC: Spec = {
  users: { user: ['create', 'read', 'update', 'delete'], role: ['create', 'read', 'update', 'delete', 'assign'], audit: ['read'] },
  tenant: { profile: ['read', 'update'], branch: ['create', 'read', 'update', 'delete'], settings: ['read', 'update'], calendar: ['create', 'read', 'update', 'delete'] },
  academic: { program: ['create', 'read', 'update', 'delete'], level: ['create', 'read', 'update', 'delete'], group: ['create', 'read', 'update', 'delete'], course: ['create', 'read', 'update', 'delete'], classroom: ['create', 'read', 'update', 'delete'], class: ['create', 'read', 'update', 'delete'], subject: ['create', 'read', 'update', 'delete'], batch: ['create', 'read', 'update', 'delete'], session: ['create', 'read', 'update'] },
  students: { student: ['create', 'read', 'update', 'delete', 'export'], enrollment: ['create', 'read', 'update', 'approve'], guardian: ['create', 'read', 'update'] },
  teachers: { teacher: ['create', 'read', 'update', 'delete'] },
  schedule: { session: ['create', 'read', 'update', 'delete'], room: ['create', 'read', 'update', 'delete'] },
  attendance: { record: ['create', 'read', 'update', 'export'] },
  fees: { rule: ['create', 'read', 'update', 'delete'], invoice: ['create', 'read', 'update', 'delete', 'export'], payment: ['create', 'read', 'approve', 'export'], discount: ['create', 'approve'] },
  accounts: { ledger: ['read', 'export'], expense: ['create', 'read', 'update', 'approve'] },
  notify: { template: ['create', 'read', 'update'], message: ['create', 'read'] },
  guardians: { account: ['create', 'read'] },
  platform: { tenant: ['read', 'update', 'approve'], plan: ['create', 'read', 'update'], user: ['create', 'read'], support: ['impersonate'] },
};

export interface PermissionRow { key: string; module: string; resource: string; action: string }

export const PERMISSIONS: PermissionRow[] = Object.entries(SPEC).flatMap(([module, res]) =>
  Object.entries(res).flatMap(([resource, actions]) => actions.map((action) => ({ key: `${module}.${resource}.${action}`, module, resource, action }))),
);

const TENANT_MODULES = Object.keys(SPEC).filter((m) => m !== 'platform').map((m) => `${m}.*`);

export interface SystemRole { key: string; name: string; tenantLevel: boolean; perms: string[] }

/** Permission keys a tenant role may hold: catalog keys or `module.*` / `module.resource.*` wildcards, never platform.* or `*`. */
export function validTenantPermissionKey(key: string): boolean {
  if (key.startsWith('platform.') || key === '*') return false;
  if (PERMISSIONS.some((p) => p.key === key)) return true;
  if (key.endsWith('.*')) { const prefix = key.slice(0, -1); return PERMISSIONS.some((p) => p.key.startsWith(prefix)); }
  return false;
}

export const SYSTEM_ROLES: SystemRole[] = [
  { key: 'super_admin', name: 'Super admin', tenantLevel: false, perms: ['*'] },
  { key: 'platform_admin', name: 'Platform admin', tenantLevel: false, perms: ['platform.*'] },
  { key: 'support', name: 'Support', tenantLevel: false, perms: ['platform.tenant.read', 'platform.support.*'] },
  { key: 'owner', name: 'Owner', tenantLevel: true, perms: TENANT_MODULES },
  { key: 'center_admin', name: 'Center admin', tenantLevel: true, perms: TENANT_MODULES.filter((p) => p !== 'users.*').concat(['users.user.*', 'users.role.read']) },
  { key: 'branch_manager', name: 'Branch manager', tenantLevel: true, perms: ['academic.*', 'students.*', 'teachers.*', 'schedule.*', 'attendance.*', 'fees.invoice.read', 'fees.payment.read', 'tenant.branch.read', 'notify.message.*'] },
  { key: 'academic_coordinator', name: 'Academic coordinator', tenantLevel: true, perms: ['academic.*', 'schedule.*', 'attendance.*', 'teachers.teacher.read', 'students.student.read', 'students.enrollment.read'] },
  { key: 'accounts_manager', name: 'Accounts manager', tenantLevel: true, perms: ['fees.*', 'accounts.*', 'students.student.read', 'students.enrollment.read'] },
  { key: 'receptionist', name: 'Receptionist', tenantLevel: true, perms: ['students.student.create', 'students.student.read', 'students.student.update', 'students.enrollment.create', 'students.enrollment.read', 'students.guardian.*', 'fees.payment.create', 'fees.invoice.read', 'attendance.record.read'] },
  { key: 'teacher', name: 'Teacher', tenantLevel: true, perms: ['academic.batch.read', 'schedule.session.read', 'attendance.record.create', 'attendance.record.read', 'attendance.record.update', 'students.student.read'] },
  { key: 'student', name: 'Student', tenantLevel: true, perms: ['schedule.session.read', 'attendance.record.read', 'fees.invoice.read', 'fees.payment.read'] },
  { key: 'guardian', name: 'Guardian', tenantLevel: true, perms: ['schedule.session.read', 'attendance.record.read', 'fees.invoice.read', 'fees.payment.read'] },
];
