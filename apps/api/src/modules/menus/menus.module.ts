import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { MenusController } from './menus.controller';
import { MenusService } from './menus.service';

/** Menu cards as PDF (FEAT-024 P9; register DR-161 ab). */
@Module({
  imports: [FilesModule],
  controllers: [MenusController],
  providers: [MenusService],
  exports: [MenusService],
})
export class MenusModule {}
