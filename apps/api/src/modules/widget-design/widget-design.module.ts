import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { WidgetAssetsController } from './widget-assets.controller';
import { WidgetAssetsService } from './widget-assets.service';
import { WidgetDesignController } from './widget-design.controller';
import { WidgetDesignService } from './widget-design.service';
import { WidgetEmbedService } from './widget-embed.service';

/** The booking widget design: draft, publish, restore, images and embedding (FEAT-021; DR-146, DR-157, DR-158). */
@Module({
  imports: [FilesModule],
  controllers: [WidgetDesignController, WidgetAssetsController],
  providers: [WidgetDesignService, WidgetAssetsService, WidgetEmbedService],
  exports: [WidgetAssetsService, WidgetEmbedService],
})
export class WidgetDesignModule {}
