import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { GiftCardImagesController, WidgetAssetsController } from './widget-assets.controller';
import { WidgetAssetsService } from './widget-assets.service';
import { WidgetDesignController } from './widget-design.controller';
import { WidgetDesignService } from './widget-design.service';
import { WidgetEmbedService } from './widget-embed.service';

/**
 * The booking widget design: draft, publish, restore, images and embedding
 * (FEAT-021; DR-146, DR-157, DR-158); the gift card product editor's image
 * routes on the same store (FEAT-025, DR-174 a).
 */
@Module({
  imports: [FilesModule],
  controllers: [WidgetDesignController, WidgetAssetsController, GiftCardImagesController],
  providers: [WidgetDesignService, WidgetAssetsService, WidgetEmbedService],
  exports: [WidgetAssetsService, WidgetEmbedService],
})
export class WidgetDesignModule {}
