import type { LocationAdvice } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { adviceFacts, adviceWriterFromEnv, anthropicAdviceWriter } from './advice-wording.ts';
import type { AnthropicConfig } from '../imports/anthropic.ts';
import { importAiFromEnv } from '../imports/ai.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const advice: LocationAdvice = {
  locationId: ID,
  from: '2027-01-01',
  to: '2027-01-31',
  datesChecked: 3,
  items: [
    {
      kind: 'minimum-blocks',
      partySize: 2,
      days: [{ date: '2027-01-13', times: ['17:00', '17:15', '21:00'], tables: ['402'] }],
      subjects: ['402'],
      maxParty: null,
      seats: null,
      demand: { requests: 40, rejected: 6 },
      weekday: null,
      count: null,
      of: null,
      changes: [{ target: 'table', id: ID, label: '402', field: 'minParty', from: 3, to: 2 }],
    },
  ],
};

const config: AnthropicConfig = {
  apiKey: 'test',
  model: 'claude-opus-5-5',
  maxTokens: 16_000,
  extractionMaxTokens: 64_000,
  effort: 'medium',
  maxRetries: 0,
  timeoutMs: 10_000,
  inferenceGeo: null,
  baseURL: null,
};

const fake = (reply: { stop_reason: string; text: string }) => {
  const sent: unknown[] = [];
  return {
    sent,
    client: {
      messages: {
        create: async (body: unknown) => {
          sent.push(body);
          return { stop_reason: reply.stop_reason, content: [{ type: 'text', text: reply.text }] };
        },
      },
    } as never,
  };
};

describe('Claude words the watcher (FEAT-037 part 4)', () => {
  it('sends only the allowlisted facts: no ids, no changes, no guest data', () => {
    const facts = adviceFacts(advice, 'nl');
    expect(Object.keys(facts).sort()).toEqual(['datesChecked', 'from', 'items', 'locale', 'to']);
    expect(Object.keys(facts.items[0]!).sort()).toEqual(
      [
        'count',
        'dates',
        'kind',
        'maxParty',
        'of',
        'partySize',
        'searches',
        'searchesWithoutTime',
        'seats',
        'tables',
        'weekday',
      ].sort(),
    );
    expect(JSON.stringify(facts)).not.toContain(ID);
    expect(facts.items[0]!.dates).toEqual([{ date: '2027-01-13', firstTime: '17:00', lastTime: '21:00', times: 3 }]);
  });

  it('is off unless switched on with a key and, in production, DR-23 or the internal trial; never throws', () => {
    const on = { AI_ADVICE_ENABLED: 'true', ANTHROPIC_API_KEY: 'k' };
    expect(adviceWriterFromEnv({})).toBeNull();
    expect(adviceWriterFromEnv({ AI_ADVICE_ENABLED: 'true' })).toBeNull();
    expect(adviceWriterFromEnv({ ...on, NODE_ENV: 'production' })).toBeNull();
    expect(adviceWriterFromEnv({ ...on, NODE_ENV: 'production', AI_ADVICE_TRIAL: 'true' })).not.toBeNull();
    expect(adviceWriterFromEnv({ ...on, NODE_ENV: 'production', AI_PROVIDER_VERIFIED: 'true' })).not.toBeNull();
    expect(adviceWriterFromEnv(on)).not.toBeNull();
    expect(adviceWriterFromEnv({ ...on, ANTHROPIC_EFFORT: 'nonsense' })).toBeNull();
  });

  it('needs no AI_PROVIDER, so the trial never opens the import (its gate stays in importAiFromEnv)', () => {
    const env = { AI_ADVICE_ENABLED: 'true', ANTHROPIC_API_KEY: 'k', NODE_ENV: 'production', AI_ADVICE_TRIAL: 'true' };
    expect(adviceWriterFromEnv(env)).not.toBeNull();
    expect(importAiFromEnv(env)).toBe('off');
  });

  it('returns the summary, and sends the facts as data inside a tag', async () => {
    const { client, sent } = fake({ stop_reason: 'end_turn', text: '{"summary":"Stellen vinden geen plek."}' });
    const write = anthropicAdviceWriter(config, client);
    expect(await write(adviceFacts(advice, 'nl'))).toBe('Stellen vinden geen plek.');
    expect(JSON.stringify(sent[0])).toContain('<watcher_facts>');
  });

  it('gives nothing on a refusal, a cut-off answer or one it cannot read', async () => {
    for (const reply of [
      { stop_reason: 'refusal', text: '' },
      { stop_reason: 'max_tokens', text: '{"summary":"half' },
      { stop_reason: 'end_turn', text: 'not json' },
    ]) {
      expect(await anthropicAdviceWriter(config, fake(reply).client)(adviceFacts(advice, 'nl'))).toBeNull();
    }
  });
});
