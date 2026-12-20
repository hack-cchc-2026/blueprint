import { BadRequestException, ConflictException } from '@nestjs/common';

export type TransportMode = 'real' | 'sim';

// Production real-only transport: simulated mode is permanently disabled.
export class TransportModes {
  constructor(_configured?: string) {}

  set(tenantId: string, mode: unknown) {
    if (!tenantId || mode !== 'real') {
      throw new BadRequestException('El modo simulado está deshabilitado. Solo se permite modo real.');
    }
    return { transportMode: 'real' as const };
  }

  get(_tenantId: string): TransportMode {
    return 'real';
  }

  forRequest(_tenantId: string, input: unknown, _forceSim = false): TransportMode {
    if (input && typeof input === 'object' && 'transportMode' in input && input.transportMode === 'sim') {
      throw new BadRequestException('El modo simulado está deshabilitado. Usa transporte real.');
    }
    return 'real';
  }
}
