import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@destraba/database';
import type { ZodError } from 'zod';

const labels: Record<string, string> = {
  companyName: 'Nombre de la constructora', companySlug: 'Identificador corto',
  fullName: 'Nombre completo', initialProjectName: 'Obra inicial',
  email: 'Correo electrónico', password: 'Contraseña', projectAssignments: 'Obra y cargo',
  code: 'Código', name: 'Nombre', floors: 'Pisos', siteFixedDailyClp: 'Costo diario',
  location: 'Ubicación', latitude: 'Latitud', longitude: 'Longitud',
  start: 'Hora de inicio', end: 'Hora de término', timezone: 'Zona horaria',
  holidays: 'Feriados', days: 'Días laborales',
  sku: 'Código de material', unit: 'Unidad', quantity: 'Cantidad', resourceId: 'Material',
  expectedRemainingQty: 'Saldo de la orden',
  expectedUpdatedAt: 'Fecha de actualización', idempotencyKey: 'Identificador de entrada',
};

export function validationError(error: ZodError) {
  return new BadRequestException(validationMessages(error));
}

export function validationMessages(error: ZodError) {
  return error.issues.map(issue => {
    const field = [...issue.path].reverse().find(part => typeof part === 'string');
    const label = labels[String(field)] ?? 'Campo';
    let message = issue.message;
    if (issue.code === 'too_small' || issue.code === 'too_big') {
      const bound = issue.code === 'too_small' ? 'mínimo ' + issue.minimum : 'máximo ' + issue.maximum;
      message = bound + (issue.type === 'string' ? ' caracteres' : '');
    } else if (issue.code === 'invalid_type' || issue.code === 'invalid_enum_value') {
      message = 'valor inválido';
    } else if (issue.code === 'invalid_string' && issue.validation === 'email') {
      message = 'ingresa una dirección válida';
    } else if (issue.code === 'unrecognized_keys') {
      message = 'hay campos no permitidos';
    }
    return label + ' — ' + message;
  });
}

export function onDuplicate(message: string) {
  return (error: unknown): never => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException(message);
    }
    throw error;
  };
}
