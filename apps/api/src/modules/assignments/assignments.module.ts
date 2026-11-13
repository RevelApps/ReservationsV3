import { Module } from '@nestjs/common';
import { AssignmentService } from './assignment.service';

/** The one write path of table assignments (block B12; ADR 0004); block B18 adds the staff workflow. */
@Module({ providers: [AssignmentService], exports: [AssignmentService] })
export class AssignmentsModule {}
