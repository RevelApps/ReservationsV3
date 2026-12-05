import { Module } from '@nestjs/common';
import { objectStoreConfigFromEnv, type ObjectStore, s3ObjectStore } from '@guestit/backend';
import { AuditModule } from '../audit/audit.module';
import { AttachmentLinks } from './attachment-links';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService, OBJECT_STORE } from './attachments.service';

/**
 * Files (block B30; ARCHITECTURE.md § modules: attachment metadata,
 * quarantine and scan state, authorised access). Without OBJECT_STORAGE_*
 * or ATTACHMENT_LINK_SECRET the routes answer 503 (attachments off); the
 * scan itself runs in the worker.
 */
@Module({
  imports: [AuditModule],
  controllers: [AttachmentsController],
  providers: [
    AttachmentsService,
    {
      provide: OBJECT_STORE,
      useFactory: (): ObjectStore | null => {
        const config = objectStoreConfigFromEnv(process.env);
        return config ? s3ObjectStore(config) : null;
      },
    },
    {
      provide: AttachmentLinks,
      useFactory: (): AttachmentLinks | null => {
        const secret = process.env.ATTACHMENT_LINK_SECRET;
        return secret ? new AttachmentLinks(secret) : null;
      },
    },
  ],
  // FEAT-021 part (b): widget images use the same private storage.
  exports: [OBJECT_STORE],
})
export class FilesModule {}
