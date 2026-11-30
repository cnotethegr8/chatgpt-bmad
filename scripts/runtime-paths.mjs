import { access } from 'node:fs/promises';
import path from 'node:path';

// BMAD 7 moved memlog from the shared runtime to the Product Owner skill.
export async function resolveMemlogScript(skillsRoot, projectRoot) {
  const skillScript = path.join(skillsRoot, 'bmad-agent-po', 'scripts', 'memlog.py');
  try {
    await access(skillScript);
    return skillScript;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  const sharedScript = path.join(projectRoot, '_bmad', 'scripts', 'memlog.py');
  await access(sharedScript);
  return sharedScript;
}
