import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AnalyzeImportRequest,
  DryRunImportRequest,
  type ImportExceptions,
  ImportExceptionsQuery,
  ResolveImportRequest,
  type ImportJob,
  type ImportJobList,
  ImportUploadQuery,
  MapImportRequest,
} from '@guestit/contracts';
import type { Request } from 'express';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { importBytes, ImportUploadGuard } from './import-upload.guard';
import { ImportService } from './import.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: string) => {
  if (!UUID.test(value)) throw ApiError.notFound();
  return value.toLowerCase();
};

/**
 * Import: upload, analysis and mapping (block B23; AIMIG-001..004;
 * IMPORT-001, IMPORT-002; DR-101); dry run, exceptions and decisions (block
 * B24; AIMIG-005..009, IMPORT-003..005; DR-102). Every route needs
 * `import.execute` in the location; dietary data in a dry run needs
 * `import.dietary` as well, a merge decision `guest.merge`. The upload body
 * is the file's raw bytes (no multipart).
 */
@Controller('orgs/:orgId/locations/:locationId/imports')
export class ImportController {
  constructor(@Inject(ImportService) private readonly imports: ImportService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('import.execute')
  @UseGuards(ImportUploadGuard)
  upload(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ImportUploadQuery)) query: ImportUploadQuery,
    @Req() request: Request,
  ): Promise<ImportJob> {
    return this.imports.upload(ctx.scope, importBytes(request), query.filename ?? null, ctx.userId);
  }

  @Get()
  @RequirePermission('import.execute')
  list(@Ctx() ctx: RequestContext): Promise<ImportJobList> {
    return this.imports.list(ctx.scope);
  }

  @Get(':importId')
  @RequirePermission('import.execute')
  get(@Ctx() ctx: RequestContext, @Param('importId') importId: string): Promise<ImportJob> {
    return this.imports.get(ctx.scope, idOf(importId));
  }

  @Post(':importId/analyze')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  analyze(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(AnalyzeImportRequest)) body: AnalyzeImportRequest,
  ): Promise<ImportJob> {
    return this.imports.analyze(ctx.scope, idOf(importId), body.version, ctx.userId);
  }

  @Post(':importId/map')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('import.execute')
  map(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(MapImportRequest)) body: MapImportRequest,
  ): Promise<ImportJob> {
    return this.imports.map(ctx.scope, idOf(importId), body, ctx.userId);
  }

  @Post(':importId/dry-run')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  dryRun(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(DryRunImportRequest)) body: DryRunImportRequest,
  ): Promise<ImportJob> {
    return this.imports.dryRun(ctx.scope, idOf(importId), body, ctx.userId);
  }

  @Get(':importId/exceptions')
  @RequirePermission('import.execute')
  exceptions(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Query(new ZodBody(ImportExceptionsQuery)) query: ImportExceptionsQuery,
  ): Promise<ImportExceptions> {
    return this.imports.exceptions(ctx.scope, idOf(importId), query);
  }

  @Post(':importId/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('import.execute')
  resolve(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(ResolveImportRequest)) body: ResolveImportRequest,
  ): Promise<ImportJob> {
    return this.imports.resolve(ctx.scope, idOf(importId), body, ctx.userId);
  }
}
