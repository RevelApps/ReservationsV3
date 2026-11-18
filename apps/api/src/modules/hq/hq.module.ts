import { Module } from '@nestjs/common';
import { HqController } from './hq.controller';
import { DataExportService } from './data-export.service';
import { HqService } from './hq.service';

/** HQ: the combined day list, the week strip and sibling links (block B22c; DR-75). */
@Module({
  controllers: [HqController],
  providers: [HqService, DataExportService],
})
export class HqModule {}
