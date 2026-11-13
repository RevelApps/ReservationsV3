import { Module } from '@nestjs/common';
import { ServicesController } from './services.controller';
import { ServicesRepository } from './services.repository';

/**
 * Services, channel policy, date exceptions, service settings and the
 * operational day (block B09). The rules live once in service-rules.ts;
 * capacity (block B12) and reservations (block B13) use them and this
 * module's repository through its exports.
 */
@Module({
  controllers: [ServicesController],
  providers: [ServicesRepository],
  exports: [ServicesRepository],
})
export class ServicesModule {}
