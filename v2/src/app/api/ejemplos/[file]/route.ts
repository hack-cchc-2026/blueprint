import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';

const ALLOWED_FILES = new Set([
  '01-carta-gantt-cordillera.xlsx',
  '02-planificacion-3-semanas-bano.xlsx',
]);

export async function GET(
  _req: Request,
  context: { params: Promise<{ file: string }> },
) {
  const { file } = await context.params;
  if (!ALLOWED_FILES.has(file)) {
    return NextResponse.json({ error: 'Archivo no encontrado' }, { status: 404 });
  }

  const filePath = path.join(process.cwd(), 'ejemplos', file);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: 'Archivo no generado aún' }, { status: 404 });
  }

  const buf = fs.readFileSync(filePath);
  return new NextResponse(buf, {
    status: 200,
    headers: {
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${file}"`,
    },
  });
}
