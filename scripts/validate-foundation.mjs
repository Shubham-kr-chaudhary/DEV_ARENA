import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const requiredFiles = [
  'package.json',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  '.gitattributes',
  '.gitignore',
  '.npmrc',
  '.prettierignore',
  'prettier.config.mjs',
  '.env.example',
  'README.md',
  '.github/workflows/ci.yml',
  'apps/web/package.json',
  'apps/web/tsconfig.json',
  'apps/web/app/layout.tsx',
  'apps/web/app/page.tsx',
  'apps/web/app/login/page.tsx',
  'apps/web/app/register/page.tsx',
  'apps/web/app/problems/page.tsx',
  'apps/web/app/problems/[slug]/page.tsx',
  'apps/web/app/arena/[problemSlug]/page.tsx',
  'apps/web/app/admin/problems/page.tsx',
  'apps/web/components/arena/ArenaIcons.tsx',
  'apps/web/components/arena/MonacoCodeEditor.tsx',
  'apps/web/components/arena/CodeEditorLazy.tsx',
  'apps/web/components/arena/ProblemSpecificationPane.tsx',
  'apps/web/components/arena/ArenaTestbenchPanel.tsx',
  'apps/web/components/arena/CodingArenaWorkspace.tsx',
  'apps/web/lib/api-client.ts',
  'apps/web/lib/arena-templates.ts',
  'apps/web/lib/arena-storage.ts',
  'apps/web/lib/arena-workspace.ts',
  'apps/web/tests/page.test.ts',
  'apps/web/tests/arena.test.ts',
  'apps/api/package.json',
  'apps/api/tsconfig.json',
  'apps/api/prisma.config.ts',
  'apps/api/prisma/schema.prisma',
  'apps/api/prisma/seed.ts',
  'apps/api/prisma/migrations/migration_lock.toml',
  'apps/api/prisma/migrations/20260922145432_init/migration.sql',
  'apps/api/prisma/migrations/20261017000000_phase2_schema_reconciliation/migration.sql',
  'apps/api/src/app.ts',
  'apps/api/src/index.ts',
  'apps/api/src/auth/password.ts',
  'apps/api/src/auth/session.ts',
  'apps/api/src/auth/index.ts',
  'apps/api/src/errors/http-error.ts',
  'apps/api/src/middleware/auth.middleware.ts',
  'apps/api/src/middleware/csrf.middleware.ts',
  'apps/api/src/middleware/rate-limit.middleware.ts',
  'apps/api/src/middleware/index.ts',
  'apps/api/src/services/auth.service.ts',
  'apps/api/src/services/problem.service.ts',
  'apps/api/src/services/submission.service.ts',
  'apps/api/src/routes/v1/auth.routes.ts',
  'apps/api/src/routes/v1/problems.routes.ts',
  'apps/api/src/routes/v1/admin-problems.routes.ts',
  'apps/api/src/routes/v1/submissions.routes.ts',
  'apps/api/src/db/client.ts',
  'apps/api/src/db/health.ts',
  'apps/api/src/db/index.ts',
  'apps/api/src/repositories/types.ts',
  'apps/api/src/repositories/user.repository.ts',
  'apps/api/src/repositories/problem.repository.ts',
  'apps/api/src/repositories/submission.repository.ts',
  'apps/api/src/repositories/contest.repository.ts',
  'apps/api/src/repositories/leaderboard.repository.ts',
  'apps/api/src/repositories/audit.repository.ts',
  'apps/api/src/repositories/index.ts',
  'apps/api/tests/app.test.ts',
  'apps/api/tests/auth.test.ts',
  'apps/api/tests/problems.test.ts',
  'apps/api/tests/submissions.test.ts',
  'apps/api/tests/repositories.test.ts',
  'apps/api/tests/seed.test.ts',
  'apps/judge-worker/package.json',
  'apps/judge-worker/tsconfig.json',
  'apps/judge-worker/src/index.ts',
  'apps/judge-worker/src/types.ts',
  'apps/judge-worker/src/logger.ts',
  'apps/judge-worker/src/queue/queue.port.ts',
  'apps/judge-worker/src/sandbox/workspace-guard.ts',
  'apps/judge-worker/src/sandbox/hardened-spec.ts',
  'apps/judge-worker/src/sandbox/sandbox.port.ts',
  'apps/judge-worker/src/languages/language-runner.ts',
  'apps/judge-worker/src/comparator/output-comparator.ts',
  'apps/judge-worker/src/verdict/verdict-evaluator.ts',
  'apps/judge-worker/src/worker/judge-worker.service.ts',
  'apps/judge-worker/tests/worker-queue.test.ts',
  'apps/judge-worker/tests/runners-comparator.test.ts',
  'apps/judge-worker/tests/security.test.ts',
  'infra/judge/runtimes.json',
  'infra/judge/seccomp-profile.json',
  'packages/api-contracts/package.json',
  'packages/api-contracts/tsconfig.json',
  'packages/api-contracts/src/index.ts',
  'packages/config/package.json',
  'packages/config/tsconfig.json',
  'packages/config/src/index.ts',
  'packages/shared/package.json',
  'packages/shared/tsconfig.json',
  'packages/shared/src/index.ts',
  'docs/architecture.md',
  'docs/database.md',
  'docs/api.md',
  'docs/judge.md',
  'docs/security.md',
  'docs/deployment.md',
  'docs/development.md',
  'docs/testing.md',
  'docs/rendering.md',
  'docs/aws.md',
  'docs/troubleshooting.md',
  'docs/phase-1-validation.md',
  'docs/phase-2-validation.md',
  'docs/phase-3-validation.md',
  'docs/phase-4-validation.md',
  'docs/phase-5-validation.md',
  'docs/phase-6-7-8-validation.md',
  'docs/phase-9-10-11-validation.md',
  'apps/api/prisma/migrations/20261215000000_phase9_10_11_competitive_platform/migration.sql',
  'apps/api/src/services/avatar-storage.port.ts',
  'apps/api/src/services/profile.service.ts',
  'apps/api/src/services/leaderboard.service.ts',
  'apps/api/src/services/contest.service.ts',
  'apps/api/src/routes/v1/profiles.routes.ts',
  'apps/api/src/routes/v1/leaderboards.routes.ts',
  'apps/api/src/routes/v1/contests.routes.ts',
  'apps/api/src/routes/v1/admin-contests.routes.ts',
  'apps/api/tests/profiles.test.ts',
  'apps/api/tests/leaderboards.test.ts',
  'apps/api/tests/contests.test.ts',
  'apps/web/components/SiteHeader.tsx',
  'apps/web/lib/competitive-helpers.ts',
  'apps/web/app/profiles/[username]/page.tsx',
  'apps/web/app/settings/profile/page.tsx',
  'apps/web/app/leaderboard/page.tsx',
  'apps/web/app/contests/page.tsx',
  'apps/web/app/contests/[slug]/page.tsx',
  'apps/web/app/contests/[slug]/standings/page.tsx',
  'apps/web/app/admin/contests/page.tsx',
  'apps/web/tests/competitive.test.ts',
  'docs/adr/README.md',
  'docs/adr/ADR-001-monorepo.md',
  'docs/adr/ADR-002-frontend-architecture.md',
  'docs/adr/ADR-003-api-architecture.md',
  'docs/adr/ADR-004-judge-boundary.md',
  'docs/adr/ADR-005-package-dependency-strategy.md',
  'docs/adr/ADR-006-database-prisma.md',
  'docs/adr/ADR-007-queue-and-idempotency.md',
  'docs/adr/ADR-008-authentication-and-authorization.md',
  'docs/adr/ADR-009-rendering-and-performance.md',
  'docs/adr/ADR-010-aws-and-judge-sandboxing.md',
];

const errors = [];

for (const file of requiredFiles) {
  if (!existsSync(file)) {
    errors.push(`Missing required file: ${file}`);
  } else if (statSync(file).size === 0) {
    errors.push(`Empty required file: ${file}`);
  }
}

const ignoredDirs = new Set(['.git', 'node_modules', 'dist', '.next', 'generated']);

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    if (ignoredDirs.has(entry)) {
      continue;
    }
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else {
      results.push(relative('.', fullPath).replace(/\\/g, '/'));
    }
  }
  return results;
}

const allRepoFiles = collectFiles('.');

for (const file of allRepoFiles) {
  if (file.endsWith('.env')) {
    continue;
  }
  const content = readFileSync(file);
  if (content.includes(0x0d)) {
    errors.push(`File contains CRLF line endings: ${file}`);
  }
}

const jsonFiles = allRepoFiles.filter((file) => file.endsWith('.json'));
for (const jsonFile of jsonFiles) {
  try {
    JSON.parse(readFileSync(jsonFile, 'utf8'));
  } catch (error) {
    errors.push(`Invalid JSON in ${jsonFile}: ${String(error)}`);
  }
}

const baseTsConfig = JSON.parse(readFileSync('tsconfig.base.json', 'utf8'));
if (baseTsConfig.compilerOptions?.strict !== true) {
  errors.push('tsconfig.base.json must enable compilerOptions.strict = true');
}

// Verify baseline migration 20260922145432_init is preserved intact
const initMigrationContent = readFileSync(
  'apps/api/prisma/migrations/20260922145432_init/migration.sql',
  'utf8',
).replace(/\r\n/g, '\n');
const initMigrationHash = createHash('sha256').update(initMigrationContent).digest('hex');
const expectedInitHash = '477f0630e3801959a23961113be7fe35c954c90f0e082f77dcb8e762686c93cd';
if (initMigrationHash !== expectedInitHash) {
  const hashMismatch = `${initMigrationHash} !== ${expectedInitHash}`;
  errors.push(`Baseline migration 20260922145432_init/migration.sql was altered (${hashMismatch})`);
}

// Verify Phase 2–5 schema models and fields
const schemaText = readFileSync('apps/api/prisma/schema.prisma', 'utf8');
const requiredSchemaTokens = [
  'model Session',
  'model OAuthAccount',
  'passwordHash',
  'COMPILATION_ERROR',
  'INTERNAL_ERROR',
  'REVIEW',
  'ComparisonMode',
  'ExecutionMode',
  'idempotencyKey',
  'penaltyMinutes',
  'bestRuntimeMs',
  'bestMemoryKb',
];
for (const token of requiredSchemaTokens) {
  if (!schemaText.includes(token)) {
    errors.push(`schema.prisma is missing required token: ${token}`);
  }
}

const tsFiles = allRepoFiles.filter(
  (file) =>
    (file.startsWith('apps/') || file.startsWith('packages/')) &&
    (file.endsWith('.ts') || file.endsWith('.tsx')),
);

const allowedDraftStorageFiles = new Set([
  'apps/web/lib/arena-storage.ts',
  'apps/web/tests/arena.test.ts',
]);

const nonArenaWebRoutes = [
  'apps/web/app/page.tsx',
  'apps/web/app/login/page.tsx',
  'apps/web/app/register/page.tsx',
  'apps/web/app/problems/page.tsx',
  'apps/web/app/problems/[slug]/page.tsx',
  'apps/web/app/admin/problems/page.tsx',
];

for (const routeFile of nonArenaWebRoutes) {
  if (existsSync(routeFile)) {
    const routeSource = readFileSync(routeFile, 'utf8');
    if (/MonacoCodeEditor|CodeEditorLazy|monaco-editor/.test(routeSource)) {
      errors.push(`Non-Arena route ${routeFile} must not import Monaco Editor bundles (ADR-009)`);
    }
  }
}

for (const tsFile of tsFiles) {
  const source = readFileSync(tsFile, 'utf8');

  if (/@ts-ignore|@ts-expect-error|\b:\s*any\b|\bas\s+any\b/.test(source)) {
    errors.push(`Forbidden TypeScript suppression or explicit any in ${tsFile}`);
  }

  if (tsFile.startsWith('apps/api/') && /child_process/.test(source)) {
    errors.push(`Forbidden child_process import in API file ${tsFile}`);
  }

  if (
    (tsFile.startsWith('apps/web/') ||
      tsFile.startsWith('packages/api-contracts/') ||
      tsFile.startsWith('packages/shared/')) &&
    /@devarena\/config|@prisma\/client|from\s+['"]pg['"]|repositories/.test(source)
  ) {
    errors.push(`Forbidden server-only import in browser-safe module ${tsFile}`);
  }

  if (tsFile.startsWith('apps/web/') && /sessionStorage/.test(source)) {
    errors.push(`Forbidden sessionStorage usage in ${tsFile}`);
  }

  if (
    tsFile.startsWith('apps/web/') &&
    !allowedDraftStorageFiles.has(tsFile) &&
    /localStorage/.test(source)
  ) {
    errors.push(
      `Direct localStorage access outside apps/web/lib/arena-storage.ts is forbidden: ${tsFile}`,
    );
  }
}

if (errors.length > 0) {
  console.error('DevArena foundation & Phase 5 validation failed:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const reqCount = requiredFiles.length;
const tsCount = tsFiles.length;
const jsonCount = jsonFiles.length;
console.log(
  `DevArena Phases 9-11 validated: ${reqCount} files, ${tsCount} TS modules, ${jsonCount} JSON manifests.`,
);
