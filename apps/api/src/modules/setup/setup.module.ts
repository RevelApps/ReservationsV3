import { Module } from '@nestjs/common';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

/** The five setup steps of a location (FEAT-024 P10; register DR-161 ad). */
@Module({
  controllers: [SetupController],
  providers: [SetupService],
})
export class SetupModule {}
