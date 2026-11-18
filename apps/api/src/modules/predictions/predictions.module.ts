import { Module } from '@nestjs/common';
import { ReportingModule } from '../reporting/reporting.module';
import { PredictionsController } from './predictions.controller';
import { PredictionService } from './predictions.service';

/** The prediction service (block B21b; PRED-001..005): advisory baselines, recorded per reservation. */
@Module({
  imports: [ReportingModule],
  controllers: [PredictionsController],
  providers: [PredictionService],
  exports: [PredictionService],
})
export class PredictionsModule {}
