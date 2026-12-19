import { build } from 'vite';

export async function bundle(entry) {
  const buildResult = await build({
    logLevel: 'silent',
    build: { ssr: 'src/assistant/' + entry + '.ts', write: false },
    ssr: { noExternal: ['zod'] },
  });
  return import('data:text/javascript,' + encodeURIComponent(buildResult.output[0].code));
}
