/**
 * Sandboxed file access inside the connected workspace.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { git } from './git.js';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PROTECTED = new Set(['.git', 'git~1', '.workflow']);

export function isSecretPath(file) {
  const name = path.basename(file).toLowerCase();
  if (/^\.env(\..*)?$/.test(name)) return !/\.(example|sample|template)$/.test(name);
  return /\.(pem|key|p12|pfx)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name);
}

function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export { isInside };

/** realpath of the deepest existing ancestor, with the missing remainder re-attached. */
async function realTarget(target) {
  try {
    return await fs.realpath(target);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // A dangling symlink would be followed on write, so refuse it.
    const link = await fs.lstat(target).catch(() => null);
    if (link) throw new Error('Path goes through a broken symbolic link.');
    const parent = path.dirname(target);
    if (parent === target) return target;
    return path.join(await realTarget(parent), path.basename(target));
  }
}

function assertAllowed(relative) {
  for (const segment of relative.split(/[\\/]+/)) {
    // Windows ignores trailing dots and spaces, so normalize them away first.
    if (PROTECTED.has(segment.toLowerCase().replace(/[. ]+$/, ''))) {
      throw new Error(`Access to "${segment}" is not allowed.`);
    }
  }
  if (isSecretPath(relative)) throw new Error(`"${relative}" looks like a secrets file; access is blocked.`);
}

/** Resolve a repository-relative path, rejecting escapes, protected folders and secrets. */
export async function resolvePath(root, file) {
  if (!file || path.isAbsolute(file) || file.includes('\0') || file.includes(':')) {
    throw new Error('Use a path relative to the repository root.');
  }
  const target = path.resolve(root, file);
  const realRoot = await fs.realpath(root);
  const real = await realTarget(target);
  if (!isInside(root, target) || !isInside(realRoot, real) || real === realRoot) {
    throw new Error('Path is outside the workspace.');
  }
  assertAllowed(path.relative(root, target));
  assertAllowed(path.relative(realRoot, real));
  return real;
}

export async function listFiles(root, { prefix = '', offset = 0, limit = 500 } = {}) {
  const result = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const wanted = prefix.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const files = result.stdout
    .split('\0')
    .filter((file) => file && (!wanted || file === wanted || file.startsWith(`${wanted}/`)))
    .sort();
  return { total: files.length, offset, files: files.slice(offset, offset + limit) };
}

async function readText(absolute, label) {
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error(`"${label}" is not a file.`);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`"${label}" is larger than ${MAX_FILE_BYTES} bytes.`);
  const buffer = await fs.readFile(absolute);
  if (buffer.includes(0)) throw new Error(`"${label}" is a binary file.`);
  return buffer.toString('utf8');
}

export async function readFile(root, file, { startLine = 1, maxLines = 600 } = {}) {
  const content = await readText(await resolvePath(root, file), file);
  const lines = content.split('\n');
  const slice = lines.slice(startLine - 1, startLine - 1 + maxLines);
  return { path: file, totalLines: lines.length, startLine, endLine: startLine - 1 + slice.length, content: slice.join('\n') };
}

export async function writeFile(root, file, content) {
  const absolute = await resolvePath(root, file);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, content, 'utf8');
}

/** Replace an exact snippet; it must be unique unless replaceAll is set. */
export async function editFile(root, file, oldText, newText, replaceAll = false) {
  const absolute = await resolvePath(root, file);
  const content = await readText(absolute, file);
  const crlf = content.includes('\r\n');
  const adapt = (text) => (crlf ? text.replace(/\r?\n/g, '\r\n') : text);
  const from = adapt(oldText);
  const parts = content.split(from);
  const count = parts.length - 1;
  if (count === 0) throw new Error(`oldText was not found in "${file}".`);
  if (count > 1 && !replaceAll) {
    throw new Error(`oldText occurs ${count} times in "${file}". Add context or set replaceAll.`);
  }
  await fs.writeFile(absolute, parts.join(adapt(newText)), 'utf8');
  return count;
}

export async function deleteFile(root, file) {
  await fs.unlink(await resolvePath(root, file));
}
