import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Validator } from '@seriousme/openapi-schema-validator';
import { createContainer, type Container } from '../container';
import { createApp } from './app';
import { buildOpenApi, ROUTES } from './openapi';

let c: Container;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vocab-openapi-'));
  c = createContainer({ dbFile: ':memory:', mediaDir: dir });
});
afterEach(() => {
  c.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('OpenAPI document', () => {
  it('lists exactly the routes the app serves', () => {
    const app = createApp(c);
    // Middleware and the /api/* fallback are registered as ALL.
    const served = new Set(app.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method.toLowerCase()} ${r.path}`));
    const documented = new Set(ROUTES.map((r) => `${r.method} ${r.path}`));
    expect(
      [...served].filter((r) => !documented.has(r)),
      'served but not documented',
    ).toEqual([]);
    expect(
      [...documented].filter((r) => !served.has(r)),
      'documented but not served',
    ).toEqual([]);
    expect(documented.size).toBe(ROUTES.length); // no route listed twice
  });

  it('is a valid OpenAPI 3.1 document', async () => {
    const result = await new Validator().validate(buildOpenApi('1.2.3'));
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('describes request bodies from the same zod schemas the server checks', () => {
    const doc = buildOpenApi('1.2.3');
    const answer = (
      doc.paths['/api/progress'].post as { requestBody: { content: Record<string, { schema: { properties: Record<string, { enum?: string[]; description?: string }>; required: string[] } }> } }
    ).requestBody.content['application/json'].schema;
    expect(answer.required).toEqual(expect.arrayContaining(['deckId', 'cardId', 'skill', 'grade', 'outcome']));
    expect(answer.properties.skill.enum).toEqual(['vocab', 'reading', 'listening', 'writing']);
    expect(answer.properties.clientId.description).toMatch(/Idempotency/);
    const deck = (doc.paths['/api/studio/decks'].post as { security?: unknown[] }).security;
    expect(deck).toEqual([{ session: [] }]);
    expect(Object.keys(doc.paths)).toContain('/api/studio/decks/{id}/cards/{cardId}/audio');
    expect(Object.keys(doc.paths)).toContain('/api/studio/decks/{id}/cards/{cardId}/image');
    // Every operation says what it answers, including the shared 500.
    for (const [path, methods] of Object.entries(doc.paths))
      for (const [method, op] of Object.entries(methods as Record<string, { responses?: Record<string, unknown> }>)) {
        expect(op.responses, `${method} ${path}`).toHaveProperty('500');
        expect(
          Object.keys(op.responses!).some((code) => Number(code) < 400),
          `${method} ${path} success`,
        ).toBe(true);
      }
    expect((doc.paths['/api/studio/decks'].post as { responses: Record<string, unknown> }).responses).toHaveProperty('201');
    expect((doc.paths['/api/studio/decks'].get as { responses: Record<string, unknown> }).responses).toHaveProperty('401');
  });

  it('is served as JSON', async () => {
    const res = await createApp(c).request('/api/openapi.json');
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; info: { version: string } };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toMatch(/^\d+\.\d+\.\d+/);
  });
});
