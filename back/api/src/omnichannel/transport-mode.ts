import { BadRequestException, ConflictException } from '@nestjs/common';

export type TransportMode = 'sim' | 'real';

// One instance per channel. A request takes a snapshot before its first await.
// A simulation can never switch a concurrent request to a different provider.
export class TransportModes {
  private readonly overrides = new Map<string, TransportMode>();
  private readonly fallback: TransportMode;

  constructor(configured?: string) {
    this.fallback = configured === 'sim' ? 'sim' : 'real';
  }

  set(tenantId: string, mode: unknown) {
    if (!tenantId || (mode !== 'real' && mode !== 'sim')) {
      throw new BadRequestException('Selecciona un modo válido.');
    }
    this.overrides.set(tenantId, mode);
    return { transportMode: mode };
  }

  get(tenantId: string): TransportMode {
    return this.overrides.get(tenantId) ?? this.fallback;
  }

  forRequest(tenantId: string, input: unknown, forceSim = false): TransportMode {
    if (forceSim) return 'sim';
    const mode = this.get(tenantId);
    if (input && typeof input === 'object' && 'transportMode' in input && input.transportMode !== mode) {
      throw new ConflictException('El modo de envío cambió. Actualiza el estado antes de continuar.');
    }
    return mode;
  }
}
