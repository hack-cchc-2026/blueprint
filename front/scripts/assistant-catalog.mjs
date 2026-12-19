// The API consumes a fixed, data-only snapshot of the client validators.
// No API keys or service credentials are needed to rebuild this file.
import { bundle } from './assistant-bundle.mjs';
export { bundle };
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const path = new URL('../../back/api/src/ai/assistant-catalog.json', import.meta.url);
function describe(schema) {
  const s = schema._def;
  let type;
  switch (s.typeName) {
    case 'ZodObject':
      type =
        '{' +
        Object.entries(schema.shape)
          .map(([key, value]) => key + (value.isOptional() ? '?:' : ':') + describe(value))
          .join(', ') +
        '}';
      break;
    case 'ZodLiteral':
      type = JSON.stringify(s.value);
      break;
    case 'ZodEnum':
      type = s.values.join('|');
      break;
    case 'ZodUnion':
      type = s.options.map(describe).join('|');
      break;
    case 'ZodRecord':
      type = '{key:' + describe(s.valueType) + '}';
      break;
    case 'ZodArray':
      type = '[' + describe(s.type) + ']';
      break;
    case 'ZodEffects':
      type = describe(s.schema);
      break;
    case 'ZodOptional':
    case 'ZodDefault':
      type = describe(s.innerType);
      break;
    case 'ZodNullable':
      type = describe(s.innerType) + '|null';
      break;
    case 'ZodString':
      type = 'string';
      break;
    case 'ZodNumber':
      type = 'number';
      break;
    case 'ZodBoolean':
      type = 'boolean';
      break;
    default:
      throw new Error('Unmapped assistant schema ' + s.typeName);
  }
  return type + (s.description && s.innerType?.description !== s.description ? ' (' + s.description + ')' : '');
}

export async function catalog() {
  const { tools, byName } = await bundle('catalog');
  if (tools.length !== byName.size) throw new Error('Duplicate tool');
  return Object.fromEntries(tools.map((t) => [t.name, t.description + ' ' + describe(t.schema)]));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(path, JSON.stringify(await catalog(), null, 2) + '\n');
}
