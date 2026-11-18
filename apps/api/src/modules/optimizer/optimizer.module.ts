import { Module } from '@nestjs/common';
import { AssignmentsModule } from '../assignments/assignments.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { CapacityModule } from '../capacity/capacity.module';
import { OptimizerConfigService } from './optimizer-config.service';
import { LocationOptimizerController, OrganisationOptimizerController } from './optimizer.controller';
import { OptimizerBudget, OptimizerService } from './optimizer.service';

/**
 * The table optimizer (block B19; ADR 0005; decision B11 advice only): scoring
 * and the planner (pure; scoring.ts, planner.ts) over the one constraint
 * engine, the configuration, and applying a plan through the one assignment
 * service under the capacity lock. Block B20 adds suggestions and the
 * decision log.
 */
@Module({
  imports: [AssignmentsModule, AuthorizationModule, CapacityModule],
  controllers: [OrganisationOptimizerController, LocationOptimizerController],
  providers: [OptimizerConfigService, OptimizerService, { provide: OptimizerBudget, useValue: new OptimizerBudget() }],
})
export class OptimizerModule {}
