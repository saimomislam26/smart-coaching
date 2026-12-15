import { defineConfig } from 'vitest/config';

// The plan limits (students, teachers, branches, import rows, feature gates) are switched OFF for the general test suites so they can create as many
// records as they need on the default trial plan; test/plan-limits.test.ts switches them back on. Production always enforces them.
export default defineConfig({ test: { env: { PLAN_LIMITS_ENFORCED: 'false', PLATFORM_SSLCZ_STORE_ID: '', PLATFORM_SSLCZ_STORE_PASSWORD: '' }, testTimeout: 30_000, hookTimeout: 120_000 } });
