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
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  AnalyzeImportRequest,
  CommitImportRequest,
  DryRunImportRequest,
  type ImportReport,
  ImportReportQuery,
  ResumeImportRequest,
  RollbackImportRequest,
  type ImportExceptions,
  ImportExceptionsQuery,
  ResolveImportRequest,
  type ImportJob,
  type ImportJobList,
  ImportUploadQuery,
  MapImportRequest,
  ExtractImportRequest,
  CancelImportRequest,
  type ImportTemplate,
  type ImportOverbooking,
  type ImportTemplateList,
  RetireImportTemplateRequest,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { RequirePermission } from '../tenancy/access';
import { Ctx, type RequestContext } from '../tenancy/request-context';
import { importBytes, ImportUploadGuard } from './import-upload.guard';
import { ImportCommitService } from './import-commit.service';
import { ImportService } from './import.service';
import { ImportTemplatesService } from './import-templates.service';
import { ImportCapacityService } from './import-capacity.service';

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
 * is the file's raw bytes (no multipart). Commit, resume, rollback and the
 * report (block B25; AIMIG-010..013, IMPORT-006..009; DR-103): the work runs
 * as jobs in the api; the routes answer 202 with the job.
 */
@Controller('orgs/:orgId/locations/:locationId/imports')
export class ImportController {
  constructor(
    @Inject(ImportService) private readonly imports: ImportService,
    @Inject(ImportCommitService) private readonly commits: ImportCommitService,
    @Inject(ImportTemplatesService) private readonly templates: ImportTemplatesService,
    @Inject(ImportCapacityService) private readonly capacity: ImportCapacityService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermission('import.execute')
  @UseGuards(ImportUploadGuard)
  upload(
    @Ctx() ctx: RequestContext,
    @Query(new ZodBody(ImportUploadQuery)) query: ImportUploadQuery,
    @Req() request: Request,
  ): Promise<ImportJob> {
    return this.imports.upload(ctx.scope, importBytes(request), query.filename ?? null, ctx.userId, {
      batchId: query.batchId?.toLowerCase(),
      group: query.group === 'true',
      serviceList: query.serviceList !== undefined,
    });
  }

  @Get()
  @RequirePermission('import.execute')
  list(@Ctx() ctx: RequestContext): Promise<ImportJobList> {
    return this.imports.list(ctx.scope);
  }

  // FEAT-027: learned templates — declared before ':importId' so 'templates' is not read as an import id.
  @Get('templates')
  @RequirePermission('import.execute')
  listTemplates(@Ctx() ctx: RequestContext): Promise<ImportTemplateList> {
    return this.templates.list(ctx.scope);
  }

  @Post('templates/:templateId/retire')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('import.execute')
  retireTemplate(
    @Ctx() ctx: RequestContext,
    @Param('templateId') templateId: string,
    @Body(new ZodBody(RetireImportTemplateRequest)) body: RetireImportTemplateRequest,
  ): Promise<ImportTemplate> {
    return this.templates.retire(ctx.scope, idOf(templateId), body.rowVersion, ctx.userId);
  }

  /** FEAT-027 (DR-178 d): the services the import's new reservations would take over their limit. */
  @Get(':importId/overbooking')
  @RequirePermission('import.execute')
  overbooking(@Ctx() ctx: RequestContext, @Param('importId') importId: string): Promise<ImportOverbooking> {
    return this.capacity.overbooking(ctx.scope, idOf(importId));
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

  /** FEAT-027 (DR-178 b): permission to send this document to the AI layer, once. */
  @Post(':importId/extract')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  extract(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(ExtractImportRequest)) body: ExtractImportRequest,
  ): Promise<ImportJob> {
    return this.imports.extract(ctx.scope, idOf(importId), body.version, ctx.userId);
  }

  /** FEAT-027: stop an import before its commit. */
  @Post(':importId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('import.execute')
  cancel(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(CancelImportRequest)) body: CancelImportRequest,
  ): Promise<ImportJob> {
    return this.imports.cancel(ctx.scope, idOf(importId), body.version, ctx.userId);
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

  @Post(':importId/commit')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  commit(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(CommitImportRequest)) body: CommitImportRequest,
  ): Promise<ImportJob> {
    return this.commits.commit(ctx.scope, idOf(importId), body, ctx.userId);
  }

  @Post(':importId/resume')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  resume(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(ResumeImportRequest)) body: ResumeImportRequest,
  ): Promise<ImportJob> {
    return this.commits.resume(ctx.scope, idOf(importId), body, ctx.userId);
  }

  @Post(':importId/rollback')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermission('import.execute')
  rollback(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Body(new ZodBody(RollbackImportRequest)) body: RollbackImportRequest,
  ): Promise<ImportJob> {
    return this.commits.rollback(ctx.scope, idOf(importId), body, ctx.userId);
  }

  /** The import report as JSON, or with `format=csv` as a download (codes only, formula-safe). */
  @Get(':importId/report')
  @RequirePermission('import.execute')
  async report(
    @Ctx() ctx: RequestContext,
    @Param('importId') importId: string,
    @Query(new ZodBody(ImportReportQuery)) query: ImportReportQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ImportReport | StreamableFile> {
    if (query.format !== 'csv') return this.commits.report(ctx.scope, idOf(importId));
    const { filename, body } = await this.commits.reportCsv(ctx.scope, idOf(importId), ctx.userId);
    response.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(body, {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${filename}"`,
      length: body.length,
    });
  }
}
