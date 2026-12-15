export type UserType = 'platform' | 'staff' | 'teacher' | 'student' | 'guardian';

/** Claims carried in the 15-minute access token (issued by the Auth service). */
export interface JwtClaims {
  sub: string;
  tenant_id: string | null;       // null for platform users
  user_type: UserType;
  roles: string[];
  perms: string[];                // permission keys, e.g. fees.invoice.create (may contain wildcards "fees.*")
  branch_ids?: string[];          // branch-scoped staff: restricts data to these branches (empty/undefined = whole tenant)
  linked_student_ids?: string[];  // guardians: ONLY these students are accessible
  profile_ref_id?: string;        // teacher/student/guardian record id in core
  sid?: string;                   // session id
  lapsed?: boolean;               // the center's plan ended: this owner session may only see the plan and pay for it
  exp?: number; iat?: number; iss?: string;
}
