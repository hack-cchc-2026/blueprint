import { Global, Module } from '@nestjs/common';
import { VectorStoreService } from './vector-store.service';
import { VectorStoreController } from './vector-store.controller';

@Global()
@Module({
  providers: [VectorStoreService],
  controllers: [VectorStoreController],
  exports: [VectorStoreService],
})
export class VectorStoreModule {}
