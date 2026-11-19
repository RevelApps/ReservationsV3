import { Module } from '@nestjs/common';
import { AssignmentWorkflowModule } from '../assignment-workflow/assignment-workflow.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { PosConnectionsController } from './pos-connections.controller';
import { PosConnectionsService } from './pos-connections.service';
import { PosEventsController, PosIntakeController } from './pos/pos-events.controller';
import { PosEventsService } from './pos/pos-events.service';
import { POS_WALKINS, posWalkInsFromEnv } from './pos/pos-walkins.config';

/**
 * Integration records (block B27b; ADM-003; ADR 0015): POS connections per
 * location. Block B35 (POS-001; DR-03, DR-99) adds the signing secret and the
 * signed walk-in intake, which creates walk-ins through the walk-in service.
 * Nothing is ever written to a POS. The external-data adapter of block B34
 * has its own module.
 */
@Module({
  imports: [AuthorizationModule, AssignmentWorkflowModule],
  controllers: [PosConnectionsController, PosIntakeController, PosEventsController],
  providers: [
    PosConnectionsService,
    PosEventsService,
    { provide: POS_WALKINS, useFactory: () => posWalkInsFromEnv(process.env) },
  ],
  exports: [POS_WALKINS],
})
export class IntegrationsModule {}
