import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { MAX_FILES_IN_BUNDLE, MAX_UNZIPPED_BYTES } from './constants.js';
import type { ValidationIssue } from './scanner.js';
import {
  validateBundleFiles,
  validateBundlePath,
  type BundleValidationResult,
  type ValidateBundleOptions,
} from './validator.js';

async function collectFiles(
  rootDir: string,
  currentDir: string,
  files: Map<string, Uint8Array>,
  issues: ValidationIssue[],
  state: { count: number; totalBytes: number; aborted: boolean },
): Promise<void> {
  if (state.aborted) return;

  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const entry of entries) {
    if (state.aborted) return;
    const fullPath = join(currentDir, entry.name);
    const relPath = relative(rootDir, fullPath).split('\\').join('/');

    if (entry.isDirectory()) {
      const lower = entry.name.toLowerCase();
      if (lower === 'node_modules' || lower === '.git' || lower === '.svn' || lower === '.hg') {
        issues.push({
          code: 'FORBIDDEN_FILE',
          severity: 'error',
          file: relPath,
          message: `Forbidden directory "${relPath}" is not allowed in submission bundles`,
        });
        continue;
      }
      if (relPath.split('/').length === 1 && relPath !== 'assets') {
        issues.push({
          code: 'UNEXPECTED_ROOT_DIR',
          severity: 'error',
          file: relPath,
          message: `Unexpected root directory "${relPath}". Only assets/ is allowed`,
        });
        continue;
      }
      await collectFiles(rootDir, fullPath, files, issues, state);
      continue;
    }

    if (!entry.isFile()) {
      issues.push({
        code: 'INVALID_PATH',
        severity: 'error',
        file: relPath,
        message: `Non-regular file "${relPath}" (such as symlink) is not allowed`,
      });
      continue;
    }

    state.count += 1;
    if (state.count > MAX_FILES_IN_BUNDLE) {
      state.aborted = true;
      issues.push({
        code: 'TOO_MANY_FILES',
        severity: 'error',
        message: `Directory exceeds ${MAX_FILES_IN_BUNDLE} file limit`,
      });
      return;
    }

    const pathCheck = validateBundlePath(relPath);
    if (!pathCheck.valid) {
      issues.push({
        code: pathCheck.code,
        severity: 'error',
        file: relPath,
        message: pathCheck.message,
      });
      continue;
    }

    const fileStat = await stat(fullPath);
    state.totalBytes += fileStat.size;
    if (state.totalBytes > MAX_UNZIPPED_BYTES) {
      state.aborted = true;
      issues.push({
        code: 'UNZIPPED_TOO_LARGE',
        severity: 'error',
        file: relPath,
        message: `Directory exceeds ${MAX_UNZIPPED_BYTES} byte (25 MB) unzipped limit`,
      });
      return;
    }

    const buf = await readFile(fullPath);
    files.set(relPath, new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  }
}

/**
 * Validate a local submission directory against the canonical Gamelet bundle rules.
 */
export async function validateDirectoryBundle(
  dirPath: string,
  options: Omit<ValidateBundleOptions, 'zipBytes'> = {},
): Promise<BundleValidationResult> {
  const files = new Map<string, Uint8Array>();
  const preIssues: ValidationIssue[] = [];
  const state = { count: 0, totalBytes: 0, aborted: false };

  await collectFiles(dirPath, dirPath, files, preIssues, state);

  if (state.aborted) {
    return {
      valid: false,
      issues: preIssues,
      stats: {
        fileCount: state.count,
        unzippedBytes: state.totalBytes,
      },
    };
  }

  const result = await validateBundleFiles(files, options);
  if (preIssues.length > 0) {
    result.issues.unshift(...preIssues);
    result.valid = false;
  }

  return result;
}
