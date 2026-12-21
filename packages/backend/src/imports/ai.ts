import type { AiMappingRequest, TargetField } from '@guestit/contracts';
import { anthropicConfigFromEnv, anthropicImportAi } from './anthropic.ts';
import { dictionaryChoices, isBookingsColumn, RESERVATION_CORE_WORDS } from './dictionary.ts';
import { KNOWN_VALUES, valueKey } from './normalise.ts';

/**
 * The AI layer's port (block B23; ADR 0005, ADR 0021; register DR-23,
 * DR-101 a, DR-178 a). A provider receives only the masked request
 * (`masking.ts`) and answers anything at all: its answer is untrusted input
 * and goes through `validateProposal`. Without a provider the AI is off and
 * the mapping is manual. `simulated` answers from a fixed dictionary of
 * column names, for development and tests, and is refused in production;
 * `anthropic` is Claude (`anthropic.ts`), allowed in production only once
 * DR-23 is verified (`AI_PROVIDER_VERIFIED=true`).
 */
export interface ImportAiProvider {
  readonly name: string;
  readonly modelVersion: string;
  /** `meter` receives the tokens of every call made, also of a failed or refused one. */
  propose(request: AiMappingRequest, meter?: AiMeter): Promise<unknown>;
  /** FEAT-027 documents (DR-178 b): records from unstructured content; only providers that can read documents. */
  extract?(request: AiExtractionRequest, meter?: AiMeter): Promise<unknown>;
}

/** One call to the model, as recorded on the import (`import_ai_call`). */
export interface AiUsage {
  purpose: 'mapping' | 'extraction';
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  durationMs: number;
  outcome: 'ok' | 'refused' | 'failed' | 'incomplete';
  inferenceGeo: string | null;
}
export type AiMeter = (usage: AiUsage) => void;

/** One part of a document for extraction: text (with its page) or an image or a PDF as it is. */
export type AiExtractionPart =
  | { kind: 'text'; page: number | null; text: string }
  | {
      kind: 'image';
      page: number | null;
      mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      data: Buffer;
    }
  | { kind: 'pdf'; data: Buffer };

export interface AiExtractionRequest {
  instructions: string;
  targetFields: readonly TargetField[];
  parts: readonly AiExtractionPart[];
}

export { AiRefusedError } from './errors.ts';

export type ImportAiSetting = 'off' | 'simulated' | 'anthropic';

/** AI_PROVIDER (docs/operations/DEPLOYMENT-AND-OPERATIONS.md): unset or `off`, `simulated` outside production, `anthropic`. */
export function importAiFromEnv(env: Record<string, string | undefined>): ImportAiSetting {
  const value = (env.AI_PROVIDER ?? '').trim();
  if (value === '' || value === 'off') return 'off';
  if (env.AI_IMPORT_ENABLED?.trim() === 'false') return 'off';
  if (value === 'simulated') {
    if (env.NODE_ENV === 'production') throw new Error('AI_PROVIDER=simulated is not allowed in production');
    return 'simulated';
  }
  if (value === 'anthropic') {
    // ADR 0021 § 3: real AI stays off in production until DR-23 (EU processing, no retention, agreement) is verified.
    if (env.NODE_ENV === 'production' && env.AI_PROVIDER_VERIFIED?.trim() !== 'true') {
      throw new Error('AI_PROVIDER=anthropic needs AI_PROVIDER_VERIFIED=true in production (register DR-23)');
    }
    if (!env.ANTHROPIC_API_KEY?.trim()) throw new Error('AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY');
    return 'anthropic';
  }
  throw new Error(`AI_PROVIDER=${value} is not a known provider (off, simulated, anthropic; register DR-23)`);
}

export function importAiProvider(
  setting: ImportAiSetting,
  env: Record<string, string | undefined> = {},
): ImportAiProvider | null {
  if (setting === 'simulated') return simulatedImportAi();
  if (setting === 'anthropic') return anthropicImportAi(anthropicConfigFromEnv(env));
  return null;
}

/**
 * Whether original document content may be sent (DR-178 b): the provider must
 * be able to read documents, `AI_IMPORT_DOCUMENTS=true`, and in production the
 * provider must be verified. The per-import confirmation is checked on the job.
 */
export function documentsAllowedFromEnv(env: Record<string, string | undefined>, ai: ImportAiProvider | null): boolean {
  if (!ai?.extract) return false;
  if (env.AI_IMPORT_DOCUMENTS?.trim() !== 'true') return false;
  if (ai.name === 'anthropic' && env.AI_PROVIDER_VERIFIED?.trim() !== 'true') return env.NODE_ENV !== 'production';
  return true;
}

/** Normalised column names (lower case, letters and digits only) per target field. */
const SYNONYMS: Record<TargetField, readonly string[]> = {
  'guest.externalId': ['guestid', 'gastid', 'klantnummer', 'klantid', 'customerid', 'customernumber', 'relatienummer'],
  'guest.name': [
    'naam',
    'name',
    'gast',
    'guest',
    'klant',
    'customer',
    'fullname',
    'volledigenaam',
    'gastnaam',
    'guestname',
  ],
  'guest.firstName': ['voornaam', 'firstname', 'givenname', 'first'],
  'guest.lastName': ['achternaam', 'lastname', 'surname', 'familyname', 'last'],
  'guest.email': ['email', 'emailadres', 'emailaddress', 'mail', 'mailadres'],
  'guest.phone': [
    'telefoon',
    'phone',
    'tel',
    'mobiel',
    'mobile',
    'gsm',
    'telefoonnummer',
    'phonenumber',
    'mobielnummer',
  ],
  'guest.language': ['taal', 'language', 'lang', 'locale'],
  'guest.tags': ['gasttags', 'guesttags', 'labels', 'tags'],
  'guest.notes': ['gastnotitie', 'gastnotities', 'guestnotes', 'guestnote', 'klantnotitie'],
  'guest.marketingConsent': [
    'nieuwsbrief',
    'newsletter',
    'marketing',
    'optin',
    'marketingconsent',
    'marketingtoestemming',
  ],
  'guest.marketingConsentAt': [
    'toestemmingsdatum',
    'optindatum',
    'consentdate',
    'marketingconsentat',
    'registrationdateoptinmail',
  ],
  'guest.smsConsent': ['smsoptinmarket', 'smsoptin', 'smstoestemming', 'smsconsent'],
  'guest.smsConsentAt': ['registrationdateoptinsms', 'smsoptindatum', 'smsconsentat'],
  'guest.dietary': ['dieet', 'dietary', 'allergie', 'allergieen', 'allergies', 'allergy', 'dieetwensen'],
  'guest.blocked': ['geblokkeerd', 'blocked', 'blacklist', 'zwartelijst'],
  // DR-189: each Zenchef guest-export header has an exact key (a contained word would point elsewhere).
  'guest.salutation': ['civility', 'salutation', 'aanhef', 'titel', 'title'],
  'guest.companyName': ['company', 'companyname', 'bedrijf', 'bedrijfsnaam', 'firma'],
  'guest.status': ['gueststatus', 'guestrating', 'gastwaardering', 'gaststatus'],
  'guest.emailAlt': ['professionalemail', 'workemail', 'zakelijkemail', 'emailzakelijk'],
  'guest.phoneAlt': ['professionalphone', 'workphone', 'zakelijktelefoon', 'telefoonzakelijk'],
  'guest.lastActivityAt': ['updatedat', 'lastupdated', 'laatstgewijzigd', 'lastactivity', 'lastactivityat'],
  // DR-194 (the deterministic header pass, `dictionary.ts`, knows the exact Zenchef names first).
  'guest.reviewEmailConsent': ['reviewoptin', 'mailoptinreview', 'reviewconsent', 'reviewtoestemming'],
  'guest.reviewEmailConsentAt': ['registrationdateoptinreviewmail', 'reviewoptindatum'],
  'guest.reviewSmsConsent': ['smsoptinreview', 'smsreviewoptin'],
  'guest.reviewSmsConsentAt': ['registrationdateoptinreviewsms'],
  'guest.customerSince': ['customersince', 'klantsinds', 'gastsinds', 'clientdepuis'],
  'guest.importedBookings': ['bookingsnumber', 'numberofbookings', 'aantalreserveringen', 'bookingcount'],
  'guest.importedNoShow': ['hasnoshow', 'noshowcount', 'numberofnoshows'],
  'guest.allergens': ['allergiestags', 'allergytags', 'allergenen', 'allergens'],
  'guest.allergyText': ['allergiesnotes', 'allergynotes', 'allergienotities'],
  // DR-189 (part 2).
  'guest.country': ['country', 'countrycode', 'landcode', 'pays'],
  'guest.birthday': ['birthdate', 'birthday', 'dateofbirth', 'geboortedatum', 'verjaardag', 'anniversaire'],
  'guest.addressLine': ['address', 'adres', 'street', 'straat', 'streetaddress', 'addressline', 'adresse'],
  'guest.postalCode': ['zipcode', 'zip', 'postalcode', 'postcode', 'codepostal'],
  'guest.town': ['city', 'town', 'plaats', 'woonplaats', 'stad', 'ville'],
  // Chosen by a person only: which columns become note lines is their call.
  'guest.noteField': [],
  'reservation.externalId': [
    'reservationid',
    'reserveringsnummer',
    'reserveringid',
    'bookingid',
    'bookingref',
    'reference',
    'referentie',
    'id',
  ],
  'reservation.guestRef': ['gastreferentie', 'guestref', 'guestreference'],
  'reservation.date': RESERVATION_CORE_WORDS.date,
  'reservation.time': RESERVATION_CORE_WORDS.time,
  'reservation.partySize': RESERVATION_CORE_WORDS.partySize,
  'reservation.status': ['status', 'state', 'reserveringsstatus', 'bookingstatus'],
  'reservation.source': ['bron', 'source', 'kanaal', 'channel', 'herkomst'],
  'reservation.areaOrTable': ['tafel', 'table', 'area', 'ruimte', 'zone', 'tafelnummer', 'tablenumber', 'section'],
  'reservation.durationMin': ['duur', 'duration', 'minuten', 'minutes', 'durationmin', 'duurminuten'],
  'reservation.note': [
    'opmerking',
    'opmerkingen',
    'notitie',
    'notities',
    'note',
    'notes',
    'remarks',
    'comment',
    'comments',
  ],
  'reservation.tags': ['reserveringstags', 'reservationtags', 'bookingtags'],
  'reservation.cancelledAt': ['geannuleerdop', 'cancelledat', 'canceledat', 'annuleringsdatum', 'cancellationdate'],
  'reservation.noShow': ['noshow', 'nietverschenen'],
  'reservation.createdAt': ['aangemaakt', 'aangemaaktop', 'created', 'createdat', 'geboektop', 'bookedat', 'bookedon'],
  'reservation.noteField': [],
};

/**
 * DR-189 (part 2): column names that name no import field although they
 * contain a field's word. Zenchef's guest export has "Has no show" (whether
 * the guest ever did not turn up, a guest fact): read as reservation.noShow it
 * would turn a guest file into a reservation file whose every row lacks a
 * date, a time and a party size.
 */
const NEVER_MAPPED = new Set(['hasnoshows', 'noshows']);

/**
 * DR-189 (part 2): fields whose words match only a whole column name. Short
 * generic words would match inside other names (city in capacity, plaats in
 * zitplaats).
 */
const EXACT_ONLY = new Set<TargetField>([
  'guest.country',
  'guest.birthday',
  'guest.addressLine',
  'guest.postalCode',
  'guest.town',
]);

const VALUE_SYNONYMS: Record<string, Record<string, string>> = {
  'reservation.status': {
    bevestigd: 'confirmed',
    confirmed: 'confirmed',
    ok: 'confirmed',
    geboekt: 'confirmed',
    booked: 'confirmed',
    aanvraag: 'request',
    request: 'request',
    requested: 'request',
    pending: 'request',
    inafwachting: 'request',
    geannuleerd: 'cancelled',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    annulering: 'cancelled',
    noshow: 'no_show',
    nietverschenen: 'no_show',
  },
  'guest.language': { nl: 'nl', nederlands: 'nl', dutch: 'nl', en: 'en', engels: 'en', english: 'en' },
  // DR-189: salutations and guest ratings as sources write them; the same table normalisation applies without AI.
  ...KNOWN_VALUES,
};

const key = valueKey;

/** The simulated model (DR-101 a): exact names score 0.95, a name containing a synonym 0.7. */
export function simulatedImportAi(): ImportAiProvider {
  return {
    name: 'simulated',
    modelVersion: 'simulated-1',
    propose(request) {
      const mappings: { sourceColumn: string; targetField: string; confidence: number; rationale: string }[] = [];
      const unmapped: string[] = [];
      const taken = new Set<string>();
      const valueMappings: { sourceColumn: string; sourceValue: string; targetValue: string; confidence: number }[] =
        [];
      const fields = Object.entries(SYNONYMS) as [TargetField, readonly string[]][];
      // DR-194: the known column names first (the same pass that runs without the AI); their fields are taken.
      const known = dictionaryChoices(
        request.columns.map((column) => column.name),
        { locationName: null },
      );
      for (const choice of known) if (choice.targetField) taken.add(choice.targetField);
      for (const [index, column] of request.columns.entries()) {
        const name = key(column.name);
        const fixed = known[index]!.targetField;
        let best: { field: TargetField; confidence: number } | null = fixed ? { field: fixed, confidence: 0.95 } : null;
        // DR-194 (Codex review, point 4): a bookings column is the location's count only by its exact name (the pass).
        for (const [field, words] of fixed || NEVER_MAPPED.has(name) || isBookingsColumn(column.name) ? [] : fields) {
          if (taken.has(field)) continue;
          if (words.includes(name)) {
            best = { field, confidence: 0.95 };
            break;
          }
          if (!best && !EXACT_ONLY.has(field) && words.some((word) => word.length >= 4 && name.includes(word))) {
            best = { field, confidence: 0.7 };
          }
        }
        if (!best) {
          unmapped.push(column.name);
          continue;
        }
        taken.add(best.field);
        mappings.push({
          sourceColumn: column.name,
          targetField: best.field,
          confidence: best.confidence,
          rationale:
            best.confidence > 0.9
              ? 'The column name matches the field.'
              : 'The column name contains a word for the field.',
        });
        const values = VALUE_SYNONYMS[best.field];
        if (values) {
          for (const sample of column.samples) {
            const target = values[key(sample)];
            if (target && target !== sample.trim().toLowerCase()) {
              valueMappings.push({
                sourceColumn: column.name,
                sourceValue: sample,
                targetValue: target,
                confidence: 0.9,
              });
            }
          }
        }
      }
      return Promise.resolve({ mappings, unmapped, valueMappings });
    },
  };
}
