import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

/** Messages: guest conversations and staff replies (FEAT-017, FEAT-014 item 7; DR-145, DR-155). */
@Module({
  controllers: [MessagesController],
  providers: [MessagesService],
})
export class MessagesModule {}
