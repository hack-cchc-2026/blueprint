import { Global, Module } from '@nestjs/common';
import { RoleSimulatorService } from './role-simulator.service';

@Global()
@Module({
  providers: [RoleSimulatorService],
  exports: [RoleSimulatorService],
})
export class OmnichannelModule {}
