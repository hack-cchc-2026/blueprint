import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUserContext } from '../../common/tenant-context';
import { parseWeeklyPlan, type WeeklyPlanRow } from '../../planning/weekly-import';
import { PrismaService } from '../../prisma/prisma.service';
import { erpBinding, projectErpBinding } from './config';
import { DefontanaProvider } from './defontana';
import { evaluateErpPlan, previewSupply } from './preview';

@Injectable()
export class ErpService {
  constructor(private readonly prisma: PrismaService) {}

  async projectSnapshot(user: AuthUserContext, project: { id: string; code: string; status: string; erpConfigJson?: unknown }) {
    const result = projectErpBinding(user, project);
    if (result.kind === 'local') return null;
    if (result.kind === 'invalid') throw new ServiceUnavailableException('Revisa la configuración del ERP de la obra.');
    const { binding } = result;
    const provider = new DefontanaProvider({ ...binding.connection, includeUnits: false });
    const batch = await provider.pull(binding.ref);
    return { source: binding.name, items: batch.items, orders: batch.orders };
  }

  async weeklySupply(user: AuthUserContext, project: { id: string; code: string; status: string; erpConfigJson?: unknown }, rows: WeeklyPlanRow[]) {
    const result = projectErpBinding(user, project);
    if (result.kind === 'local') return null;
    if (result.kind === 'invalid') throw new ServiceUnavailableException('Revisa la configuración del ERP de la obra.');
    const { binding } = result;
    // Unit planning is an independent extension. Weekly imports need only stock and orders.
    const provider = new DefontanaProvider({ ...binding.connection, includeUnits: false });
    const batch = await provider.pull(binding.ref);
    const { balances, shortages, covered, unmatched } = evaluateErpPlan(rows, batch);
    return {
      balances, shortages, covered,
      check: { source: binding.name, queriedAt: new Date().toISOString(), unmatched },
    };
  }

  async preview(user: AuthUserContext, projectId: string, input: unknown, file?: Express.Multer.File) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId: user.tenantId, status: 'ACTIVE' },
      select: { id: true, code: true, status: true, erpConfigJson: true },
    });
    const binding = project && erpBinding(user, project);
    if (!binding) throw new NotFoundException('No hay un ERP configurado para esta obra.');
    if (!z.object({}).strict().safeParse(input ?? {}).success || (file && !/\.(csv|xlsx)$/i.test(file.originalname))) {
      throw new BadRequestException('Solo se admite un archivo opcional CSV o XLSX.');
    }
    const rows = file ? parseWeeklyPlan(file.buffer, file.originalname) : null;
    const data = await previewSupply(new DefontanaProvider(binding.connection), binding.ref, rows);
    return { projectId, source: binding.name, queriedAt: new Date().toISOString(), ...data };
  }
}
