import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveMemlogScript } from './runtime-paths.mjs';

async function fixture(t) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'bmad-memlog-path-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const skillsRoot = path.join(projectRoot, 'skills');
  const skillScript = path.join(skillsRoot, 'bmad-agent-po', 'scripts', 'memlog.py');
  const sharedScript = path.join(projectRoot, '_bmad', 'scripts', 'memlog.py');
  return { projectRoot, skillsRoot, skillScript, sharedScript };
}

async function createScript(file) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, '');
}

test('resolves BMAD 7 skill-local memlog without a shared copy', async (t) => {
  const f = await fixture(t);
  await createScript(f.skillScript);
  assert.equal(await resolveMemlogScript(f.skillsRoot, f.projectRoot), f.skillScript);
});

test('resolves legacy shared memlog', async (t) => {
  const f = await fixture(t);
  await createScript(f.sharedScript);
  assert.equal(await resolveMemlogScript(f.skillsRoot, f.projectRoot), f.sharedScript);
});

test('prefers the skill-local memlog when both are present', async (t) => {
  const f = await fixture(t);
  await createScript(f.skillScript);
  await createScript(f.sharedScript);
  assert.equal(await resolveMemlogScript(f.skillsRoot, f.projectRoot), f.skillScript);
});

test('fails when neither memlog is available', async (t) => {
  const f = await fixture(t);
  await assert.rejects(resolveMemlogScript(f.skillsRoot, f.projectRoot), { code: 'ENOENT' });
});
