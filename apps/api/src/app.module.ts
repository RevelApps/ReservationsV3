import { Module } from '@nestjs/common';
import { ClockModule } from './common/clock';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './modules/health/health.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { ObservabilityModule } from './observability/observability.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { MembershipsModule } from './modules/authorization/memberships.module';
import { AvailabilityModule } from './modules/availability/availability.module';
import { CapacityModule } from './modules/capacity/capacity.module';
import { ReservationsModule } from './modules/reservations/reservations.module';
import { ConstraintsModule } from './modules/constraints/constraints.module';
import { FloorModule } from './modules/floor/floor.module';
import { GuestsModule } from './modules/guests/guests.module';
import { IdempotencyModule } from './modules/idempotency/idempotency.module';
import { PublicBookingModule } from './modules/public-booking/public-booking.module';
import { WaitlistModule } from './modules/waitlist/waitlist.module';
import { AssignmentWorkflowModule } from './modules/assignment-workflow/assignment-workflow.module';
import { OptimizerModule } from './modules/optimizer/optimizer.module';
import { SettingsModule } from './modules/settings/settings.module';
import { HqModule } from './modules/hq/hq.module';
import { PredictionsModule } from './modules/predictions/predictions.module';
import { FilesModule } from './modules/files/files.module';
import { ImportModule } from './modules/import/import.module';
import { ReportingModule } from './modules/reporting/reporting.module';
import { MessagesModule } from './modules/messages/messages.module';
import { WidgetDesignModule } from './modules/widget-design/widget-design.module';
import { MenusModule } from './modules/menus/menus.module';
import { GiftCardsModule } from './modules/gift-cards/gift-cards.module';
import { GiftCardShopModule } from './modules/gift-card-shop/shop.module';
import { MarketingModule } from './modules/marketing/marketing.module';
import { CmWebhookModule } from './modules/notifications/messaging/cm-webhook.module';
import { SetupModule } from './modules/setup/setup.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { ReservationTypesModule } from './modules/reservation-types/reservation-types.module';
import { ExperiencesModule } from './modules/experiences/experiences.module';
import { GoogleModule } from './modules/integrations/google/google.module';
import { AdminModule } from './modules/admin/admin.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { ServicesModule } from './modules/services/services.module';

@Module({
  imports: [
    ObservabilityModule,
    ClockModule,
    DatabaseModule,
    JobsModule,
    AuditModule,
    NotificationsModule,
    HealthModule,
    TenancyModule,
    IdempotencyModule,
    MembershipsModule,
    OnboardingModule,
    GuestsModule,
    ServicesModule,
    FloorModule,
    ConstraintsModule,
    CapacityModule,
    ReservationsModule,
    AvailabilityModule,
    PublicBookingModule,
    WaitlistModule,
    AssignmentWorkflowModule,
    OptimizerModule,
    SettingsModule,
    HqModule,
    ReportingModule,
    MessagesModule,
    WidgetDesignModule,
    MenusModule,
    GiftCardsModule,
    GiftCardShopModule,
    MarketingModule,
    CmWebhookModule,
    SetupModule,
    ReviewsModule,
    PredictionsModule,
    FilesModule,
    ImportModule,
    ReservationTypesModule,
    ExperiencesModule,
    GoogleModule,
    AdminModule,
    IntegrationsModule,
  ],
})
export class AppModule {}
