import type { Result } from './tools';

// Names and descriptions are data, even if they contain Markdown punctuation.
function literal(text: string) {
  return text.trim().replace(/\s+/g, ' ').replace(/[\\`*_{}[\]<>#|~&]/g, '\\$&');
}

export function report(
  title: string,
  rows: { name: string; detail: string }[],
  path: string,
  limit = rows.length,
): Result {
  const items = rows.slice(0, limit).map(({ name, detail }, i) =>
    `${i + 1}. **${literal(name)}**` + (detail ? `  \n   ${literal(detail)}` : ''),
  );
  const parts = [`### ${literal(title)} (${rows.length})`, items.join('\n') || 'Sin resultados.'];
  if (rows.length > limit) parts.push(`Mostré ${limit} de ${rows.length}. Puedes acotar la búsqueda.`);
  return { format: 'report', text: parts.join('\n\n'), path, animation: 'inspect' };
}
