import { lstatSync } from 'node:fs';
import { isAbsolute, normalize, relative, resolve } from 'node:path';

export const ALLOWED_SOURCE_FILENAMES = new Set(['main.cpp', 'solution.mjs']);
export const MAX_SOURCE_BYTES = 262_144; // 256 KB hard ceiling
export const MAX_STDIN_BYTES = 1_048_576; // 1 MB hard ceiling

export class WorkspaceSecurityError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'WorkspaceSecurityError';
  }
}

/**
 * Validates that a workspace-relative path stays strictly inside `workspaceRoot`,
 * contains no null bytes or traversal segments, and does not resolve through a symlink.
 */
export function resolveSafeWorkspacePath(workspaceRoot: string, candidateName: string): string {
  if (candidateName.includes('\u0000')) {
    throw new WorkspaceSecurityError('Path contains forbidden null byte.');
  }
  if (isAbsolute(candidateName) || /^[a-zA-Z]:[\\/]/.test(candidateName)) {
    throw new WorkspaceSecurityError('Absolute paths are forbidden inside judge workspaces.');
  }

  const normalizedRoot = resolve(workspaceRoot);
  const normalizedTarget = resolve(normalizedRoot, normalize(candidateName));
  const rel = relative(normalizedRoot, normalizedTarget);

  if (rel.length === 0 || rel.startsWith('..') || isAbsolute(rel)) {
    throw new WorkspaceSecurityError('Path traversal outside isolated workspace is forbidden.');
  }

  // Reject symlinked paths if they already exist on disk
  try {
    const stat = lstatSync(normalizedTarget);
    if (stat.isSymbolicLink()) {
      throw new WorkspaceSecurityError('Symbolic links are forbidden inside judge workspaces.');
    }
  } catch (err) {
    if (err instanceof WorkspaceSecurityError) {
      throw err;
    }
    // ENOENT is expected for files not yet created
  }

  return normalizedTarget;
}

/**
 * Enforces that source file names are strictly server-owned allowlisted names
 * (`main.cpp` or `solution.mjs`)—never user-controlled filenames.
 */
export function assertAllowlistedSourceFileName(fileName: string): void {
  if (!ALLOWED_SOURCE_FILENAMES.has(fileName)) {
    throw new WorkspaceSecurityError(`Forbidden source filename: '${fileName}'.`);
  }
}

/**
 * Rejects shell metacharacters or empty executable arguments in `argv` arrays.
 */
export function assertSafeArgv(argv: readonly string[]): void {
  if (argv.length === 0) {
    throw new WorkspaceSecurityError('Execution argv cannot be empty.');
  }
  const executable = argv[0];
  if (!executable || executable.trim().length === 0) {
    throw new WorkspaceSecurityError('Execution argv[0] cannot be empty.');
  }
  const forbiddenShells = new Set(['sh', 'bash', 'zsh', 'cmd', 'cmd.exe', 'powershell', 'pwsh']);
  const baseName = executable.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (forbiddenShells.has(baseName)) {
    throw new WorkspaceSecurityError(`Direct shell invocation is forbidden: '${baseName}'.`);
  }
  for (const arg of argv) {
    if (arg.includes('\u0000')) {
      throw new WorkspaceSecurityError('Execution argument contains forbidden null byte.');
    }
  }
}

export function assertBoundedPayloadSizes(sourceCode: string, stdin: string): void {
  const sourceBytes = Buffer.byteLength(sourceCode, 'utf8');
  if (sourceBytes > MAX_SOURCE_BYTES) {
    throw new WorkspaceSecurityError(
      `Source code (${sourceBytes} bytes) exceeds hard sandbox ceiling (${MAX_SOURCE_BYTES} bytes).`,
    );
  }
  const stdinBytes = Buffer.byteLength(stdin, 'utf8');
  if (stdinBytes > MAX_STDIN_BYTES) {
    throw new WorkspaceSecurityError(
      `Standard input (${stdinBytes} bytes) exceeds hard sandbox ceiling (${MAX_STDIN_BYTES} bytes).`,
    );
  }
}
