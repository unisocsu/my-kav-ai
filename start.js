'use strict';

// Run the phone API and the local OpenCode HTTP bridge in one Render container.
// OpenCode is deliberately kept under the unprivileged "node" account.
const { spawn } = require('node:child_process');

const children = new Map();
let stopping = false;

function launch(name, args, options = {}) {
  const child = spawn(process.execPath, args, {
    cwd: options.cwd || process.cwd(),
    env: options.env || process.env,
    stdio: 'inherit',
    ...(options.unprivileged ? { uid: 1000, gid: 1000 } : {})
  });
  children.set(name, child);
  child.on('error', error => {
    console.error('[supervisor] ' + name + ' failed to start:', error.message);
    shutdown(1);
  });
  child.on('exit', (code, signal) => {
    children.delete(name);
    if (!stopping) {
      console.error('[supervisor] ' + name + ' exited:', { code, signal });
      shutdown(code || 1);
    }
  });
  return child;
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children.values()) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  }
  const force = setTimeout(() => {
    for (const child of children.values()) {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 8000);
  force.unref();
  setTimeout(() => process.exit(code), 8500).unref();
}

process.on('SIGTERM', () => shutdown(0));
process.on('SIGINT', () => shutdown(0));

const workerEnv = { ...process.env, HOME: process.env.OPENCODE_HOME || '/var/lib/opencode/home' };
const phoneEnv = { ...process.env };
delete phoneEnv.OPENCODE_SERVER_PASSWORD;

launch('opencode-local', ['opencode-worker/server.js'], { unprivileged: true, env: workerEnv });
launch('phone-api', ['server.js'], { env: phoneEnv });
