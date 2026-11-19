import type { AiMappingRequest, TargetField } from '@guestit/contracts';

/**
 * The AI layer's port (block B23; ADR 0005; register DR-23, DR-101 a). A
 * provider receives only the masked request (`masking.ts`) and answers
 * anything at all: its answer is untrusted input and goes through
 * `validateProposal`. No provider is chosen yet (DR-23): without one the AI
 * is off and the mapping is manual. `simulated` answers from a fixed
 * dictionary of column names, for development and tests, and is refused in
 * production.
 */
export interface ImportAiProvider {
  readonly name: string;
  readonly modelVersion: string;
  propose(request: AiMappingRequest): Promise<unknown>;
}

export type ImportAiSetting = 'off' | 'simulated';

/** IMPORT_AI_PROVIDER (docs/operations/DEPLOYMENT-AND-OPERATIONS.md): unset or `off`, or `simulated` outside production. */
export function importAiFromEnv(env: Record<string, string | undefined>): ImportAiSetting {
  const value = (env.IMPORT_AI_PROVIDER ?? '').trim();
  if (value === '' || value === 'off') return 'off';
  if (value === 'simulated') {
    if (env.NODE_ENV === 'production') throw new Error('IMPORT_AI_PROVIDER=simulated is not allowed in production');
    return 'simulated';
  }
  throw new Error(`IMPORT_AI_PROVIDER=${value} is not a known provider (DR-23: none chosen yet)`);
}

export function importAiProvider(setting: ImportAiSetting): ImportAiProvider | null {
  return setting === 'simulated' ? simulatedImportAi() : null;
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
  'guest.dietary': ['dieet', 'dietary', 'allergie', 'allergieen', 'allergies', 'allergy', 'dieetwensen'],
  'guest.blocked': ['geblokkeerd', 'blocked', 'blacklist', 'zwartelijst'],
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
  'reservation.date': ['datum', 'date', 'reserveringsdatum', 'bookingdate', 'reservationdate', 'dag', 'day'],
  'reservation.time': ['tijd', 'time', 'aanvang', 'starttijd', 'starttime', 'arrival', 'aankomst', 'aankomsttijd'],
  'reservation.partySize': [
    'personen',
    'aantalpersonen',
    'pax',
    'covers',
    'partysize',
    'gasten',
    'guests',
    'persons',
    'aantal',
    'people',
  ],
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
};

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
};

const key = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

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
      for (const column of request.columns) {
        const name = key(column.name);
        let best: { field: TargetField; confidence: number } | null = null;
        for (const [field, words] of fields) {
          if (taken.has(field)) continue;
          if (words.includes(name)) {
            best = { field, confidence: 0.95 };
            break;
          }
          if (!best && words.some((word) => word.length >= 4 && name.includes(word))) best = { field, confidence: 0.7 };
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
