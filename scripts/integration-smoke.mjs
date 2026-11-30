import { access, appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { resolveMemlogScript } from './runtime-paths.mjs';

const repoRoot = process.cwd();
const pluginRoot = path.join(repoRoot, 'plugins', 'bmad-method');
const skillsRoot = path.join(pluginRoot, 'skills');
const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'chatgpt-bmad-smoke-'));

function run(command, args, label) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(
      `${label} failed (exit ${result.status})\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result.stdout.trim();
}

async function bootstrap(skillName) {
  const skillRoot = path.join(skillsRoot, skillName);
  const script = path.join(skillRoot, 'scripts', 'chatgpt_bootstrap.py');
  await access(script);
  const output = run('python3', [script, projectRoot], `bootstrap ${skillName}`);
  if (path.resolve(output) !== path.join(projectRoot, '_bmad')) {
    throw new Error(`Unexpected bootstrap output for ${skillName}: ${output}`);
  }
}

async function render(skillName) {
  const skillRoot = path.join(skillsRoot, skillName);
  const renderer = path.join(projectRoot, '_bmad', 'scripts', 'render_skill.py');
  const output = run(
    'uv',
    ['run', '--no-cache', renderer, '--project-root', projectRoot, '--skill', skillRoot],
    `render ${skillName}`,
  );

  // Support both the legacy path handoff and newer inline rendered workflow.
  const handoff = output.split(/\r?\n/).filter(Boolean).at(-1) ?? '';
  const prefix = 'read and follow ';
  const legacy = handoff.startsWith(prefix);
  const workflowPath = legacy ? handoff.slice(prefix.length).trim() : null;
  if (legacy && (!path.isAbsolute(workflowPath) || path.basename(workflowPath) !== 'workflow.md')) {
    throw new Error(`Invalid workflow path for ${skillName}: ${workflowPath}`);
  }
  const workflow = legacy ? await readFile(workflowPath, 'utf8') : output;
  const firstStepMatch = workflow.match(/^Read fully and follow: `([^`]+)` to begin the workflow\.$/m);
  if (!firstStepMatch || !path.isAbsolute(firstStepMatch[1])) {
    throw new Error(`Missing absolute first-step handoff for ${skillName}: ${output}`);
  }
  const firstStepPath = path.resolve(firstStepMatch[1]);
  const snapshotDir = path.dirname(firstStepPath);
  if (path.basename(firstStepPath) !== 'step-01-clarify-and-route.md' ||
      !snapshotDir.startsWith(path.join(projectRoot, '_bmad', 'render', skillName) + path.sep) ||
      (legacy && path.dirname(workflowPath) !== snapshotDir)) {
    throw new Error(`Unexpected first-step path for ${skillName}: ${firstStepPath}`);
  }
  await access(firstStepPath);
  const firstStep = await readFile(firstStepPath, 'utf8');
  if (!firstStep.includes('# Step 1: Clarify')) {
    throw new Error(`Invalid rendered first step for ${skillName}: ${firstStepPath}`);
  }
  const publishedWorkflow = await readFile(path.join(snapshotDir, 'workflow.md'), 'utf8');
  if (publishedWorkflow.trim() !== workflow.trim()) {
    throw new Error(`Renderer output differs from published workflow for ${skillName}`);
  }
}

async function exercisePmRuntime() {
  const pmSkill = path.join(skillsRoot, 'bmad-agent-pm');
  const resolveCustomization = path.join(projectRoot, '_bmad', 'scripts', 'resolve_customization.py');

  const customization = run(
    'uv',
    ['run', '--no-cache', resolveCustomization, '--skill', pmSkill, '--project-root', projectRoot, '--key', 'workflow'],
    'resolve bmad-agent-pm customization',
  );
  const parsed = JSON.parse(customization);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('PM customization did not resolve to an object');
  }
}

async function exerciseMemlogRuntime() {
  const memlog = await resolveMemlogScript(skillsRoot, projectRoot);
  const workspace = path.join(projectRoot, '_bmad-output', 'smoke-memlog');
  run('uv', ['run', '--no-cache', memlog, 'init', '--workspace', workspace, '--field', 'topic=smoke'], 'init memlog');
  run(
    'uv',
    ['run', '--no-cache', memlog, 'append', '--workspace', workspace, '--type', 'decision', '--text', 'integration smoke decision'],
    'append memlog',
  );
  const memlogPath = path.join(workspace, '.memlog.md');
  const contents = await readFile(memlogPath, 'utf8');
  if (!contents.includes('integration smoke decision')) {
    throw new Error('Memlog append did not persist the smoke decision');
  }
}

try {
  run('uv', ['--version'], 'uv availability');

  // Exercise representative core, planning, and implementation skills.
  await bootstrap('bmad-brainstorming');
  await bootstrap('bmad-agent-pm');
  await bootstrap('bmad-build');

  const configPath = path.join(projectRoot, '_bmad', 'config.toml');
  const rendererPath = path.join(projectRoot, '_bmad', 'scripts', 'render_skill.py');
  await access(configPath);
  await access(rendererPath);

  const initialConfig = await readFile(configPath, 'utf8');
  if (!initialConfig.includes('[core]') || !initialConfig.includes('[bmm]')) {
    throw new Error('Bootstrap config is missing required core/bmm sections');
  }

  // Existing project configuration must survive subsequent skill activation.
  const preservationMarker = '\n# chatgpt-bmad-smoke-preserve\n';
  await appendFile(configPath, preservationMarker);
  await bootstrap('bmad-code-review');
  const preservedConfig = await readFile(configPath, 'utf8');
  if (!preservedConfig.includes(preservationMarker.trim())) {
    throw new Error('Bootstrap overwrote existing BMAD project configuration');
  }

  // Exercise planning agent customization and the memlog utility in its upstream layout.
  await exercisePmRuntime();
  await exerciseMemlogRuntime();

  // Exercise the rendered implementation path used by bmad-build.
  await render('bmad-build');

  console.log('Integration smoke passed: bootstrap, config preservation, PM runtime, memlog, build render');
} finally {
  await rm(projectRoot, { recursive: true, force: true });
}
