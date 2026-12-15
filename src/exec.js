/**
 * Child process runner with output limits and process-tree timeouts.
 * Nothing here ever writes to stdout, which is reserved for the MCP protocol.
 */
import { spawn } from 'node:child_process';

const MAX_OUTPUT = 20 * 1024 * 1024;

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

/**
 * Run a command and resolve with { code, stdout, stderr, output, timedOut }.
 * It never rejects on a non-zero exit code.
 */
export function run(command, args = [], { cwd, env, shell = false, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let output = '';
    let timedOut = false;
    let settled = false;

    const child = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      shell,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);

    const append = (current, chunk) => (current + chunk).slice(-MAX_OUTPUT);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout = append(stdout, chunk);
      output = append(output, chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = append(stderr, chunk);
      output = append(output, chunk);
    });

    const done = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: timedOut ? 124 : code, stdout, stderr, output, timedOut });
    };
    child.on('error', (error) => {
      stderr += error.message;
      output += error.message;
      done(127);
    });
    child.on('close', (code) => done(code ?? 1));
  });
}
