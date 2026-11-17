import { Module } from '@nestjs/common';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PosConnectionsController } from './pos-connections.controller';
import { PosConnectionsService } from './pos-connections.service';

/**
 * Integration records (block B27b; ADM-003; ADR 0015): POS connections per
 * location, without credentials or provider calls until block B35 (DR-03).
 * The external-data adapter of block B34 joins this module.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [PosConnectionsController],
  providers: [PosConnectionsService],
})
export class IntegrationsModule {}
