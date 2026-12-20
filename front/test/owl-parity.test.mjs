import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Detect UI additions that need an assistant path. The live suites separately
// verify routing, permission decisions, previews and actual confirmed effects.
test('the assistant uses every signed-in screen API, including multiline calls', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const screen = new Set();
  const assistant = new Set();
  for (const file of readdirSync(src, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) continue;
    const methods = file.startsWith('assistant' + sep) ? assistant : screen;
    const tree = ts.createSourceFile(file, readFileSync(join(src, file), 'utf8'), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        const owner = node.expression.text;
        if (owner === 'api' || owner === 'hseApi') methods.add(owner + '.' + node.name.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
  // LoginPage runs before the assistant mounts. Logout is delegated to App
  // and exercised through the assistant's confirmation in the browser suite.
  for (const name of ['health', 'login', 'registerTenant', 'logout']) screen.delete('api.' + name);
  // One-time supplier calls require an administrator in the tracking panel.
  assert.ok(screen.has('api.supplyTrialCall'));
  assert.ok(!assistant.has('api.supplyTrialCall'));
  screen.delete('api.supplyTrialCall');
  assert.ok(screen.has('api.aiStatus') && screen.has('api.planningSimulate'));
  assert.deepEqual([...screen].filter((name) => !assistant.has(name)).sort(), []);
});
