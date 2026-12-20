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
  // LoginPage and BackofficeOnboardingPage run outside the signed-in assistant shell.
  // Vector memory is queried automatically by Destrabito on the backend via /ai/ask.
  for (const name of [
    'health', 'login', 'registerTenant', 'logout',
    'backofficeListTenants', 'backofficeTestErp', 'backofficeOnboardCompany',
    'backofficeConfigureProjectErp', 'backofficeUploadProjectGantt', 'backofficeSyncVector',
    'vectorStats', 'vectorDocuments', 'vectorSearch', 'vectorSync',
  ]) screen.delete('api.' + name);
  // Project deletion and shared template changes stay in their administrative
  // forms. Require their controls to remain available and out of chat execution.
  for (const method of [
    'deleteProject', 'addLookaheadTemplateItem', 'createLookaheadTemplate', 'deleteLookaheadTemplate',
    'deleteLookaheadTemplateItem', 'updateLookaheadTemplate', 'updateLookaheadTemplateItem',
  ]) {
    assert.ok(screen.has('api.' + method), method);
    assert.ok(!assistant.has('api.' + method), method);
    screen.delete('api.' + method);
  }
  // One-time supplier calls require an administrator in the tracking panel.
  assert.ok(screen.has('api.supplyTrialCall'));
  assert.ok(!assistant.has('api.supplyTrialCall'));
  screen.delete('api.supplyTrialCall');
  assert.ok(screen.has('api.aiStatus') && screen.has('api.planningSimulate'));
  assert.deepEqual([...screen].filter((name) => !assistant.has(name)).sort(), []);
});
