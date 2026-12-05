import { Module } from '@nestjs/common';
import { WidgetDesignController } from './widget-design.controller';
import { WidgetDesignService } from './widget-design.service';

/** The booking widget design: draft, publish, restore (FEAT-021; DR-146, DR-157). */
@Module({
  controllers: [WidgetDesignController],
  providers: [WidgetDesignService],
})
export class WidgetDesignModule {}
