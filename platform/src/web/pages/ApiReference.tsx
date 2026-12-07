/**
 * API reference, rendered from the server's own OpenAPI document, so it is
 * always the API that is running. The same file imports into Postman,
 * Insomnia, Bruno or any OpenAPI tool.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorNote, Spinner } from '../components/ui';

interface JsonSchema {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  format?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  $ref?: string;
}

interface Operation {
  tags: string[];
  summary: string;
  description?: string;
  operationId: string;
  'x-access': 'anyone' | 'learner' | 'member' | 'admin';
  parameters?: { name: string; in: 'path' | 'query'; required: boolean; description?: string; schema: JsonSchema }[];
  requestBody?: { content: Record<string, { schema: JsonSchema }> };
  responses: Record<string, { description?: string; $ref?: string }>;
}

interface Doc {
  info: { title: string; version: string; description: string };
  tags: { name: string }[];
  paths: Record<string, Record<string, Operation>>;
}

/** Text with `code` spans, as the OpenAPI descriptions write them. */
function Rich({ text }: { text: string }) {
  return <>{text.split(/(`[^`]+`)/).map((part, i) => (part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code> : part))}</>;
}

const ACCESS_LABEL: Record<Operation['x-access'], string> = { anyone: 'Open', learner: 'Learner session', member: 'Account', admin: 'Admin' };
const tagId = (t: string) => `api-${t.toLowerCase().replace(/[^a-z]+/g, '-')}`;

function typeOf(s: JsonSchema): string {
  if (s.anyOf) return s.anyOf.map(typeOf).join(' or ');
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (s.const !== undefined) return JSON.stringify(s.const);
  const t = Array.isArray(s.type) ? s.type.join(' or ') : (s.type ?? 'any');
  if (t === 'array' && s.items) return `array of ${typeOf(s.items)}`;
  return s.format ? `${t} (${s.format})` : t;
}

function limits(s: JsonSchema): string {
  const out: string[] = [];
  if (s.minLength !== undefined || s.maxLength !== undefined) out.push(`${s.minLength ?? 0}–${s.maxLength ?? '∞'} chars`);
  if (s.minimum !== undefined || s.maximum !== undefined) out.push(`${s.minimum ?? '−∞'} to ${s.maximum ?? '∞'}`);
  if (s.maxItems !== undefined) out.push(`up to ${s.maxItems.toLocaleString('en')} items`);
  if (s.pattern) out.push(`pattern ${s.pattern}`);
  if (s.default !== undefined) out.push(`default ${JSON.stringify(s.default)}`);
  return out.join(' · ');
}

/** Body fields as rows, nested objects (and arrays of objects) one level down as "cards[].term". */
function fields(schema: JsonSchema, prefix = '', depth = 0): { name: string; s: JsonSchema; required: boolean }[] {
  const rows: { name: string; s: JsonSchema; required: boolean }[] = [];
  for (const [name, s] of Object.entries(schema.properties ?? {})) {
    const full = `${prefix}${name}`;
    rows.push({ name: full, s, required: (schema.required ?? []).includes(name) });
    if (depth < 1) {
      if (s.properties) rows.push(...fields(s, `${full}.`, depth + 1));
      else if (s.items?.properties) rows.push(...fields(s.items, `${full}[].`, depth + 1));
    }
  }
  return rows;
}

export function ApiReferencePage() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch('/api/openapi.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Could not load the API description (${r.status}).`))))
      .then(setDoc, (e: Error) => setError(e.message));
  }, []);
  if (error) return <ErrorNote error={error} />;
  if (!doc) return <Spinner />;

  const ops = Object.entries(doc.paths).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => ({ path, method, op })));

  return (
    <div className="grid gap-8 lg:grid-cols-[200px_1fr]">
      <nav className="top-20 hidden self-start text-sm lg:sticky lg:block" aria-label="API sections">
        <div className="mb-2 font-semibold">API reference</div>
        <ul className="space-y-1">
          {doc.tags.map((t) => (
            <li key={t.name}>
              <a href={`#${tagId(t.name)}`} className="text-slate-600 hover:text-slate-900">
                {t.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="prose-doc min-w-0 max-w-3xl">
        <p className="text-sm text-slate-500">
          <Link to="/docs" className="underline">
            Manual
          </Link>{' '}
          › API reference
        </p>
        <h1 className="text-3xl font-bold">
          {doc.info.title} <span className="align-middle text-base font-normal text-slate-500">v{doc.info.version}</span>
        </h1>
        {doc.info.description.split('\n\n').map((p) => (
          <p key={p}>
            <Rich text={p} />
          </p>
        ))}
        <p>
          <a href="/api/openapi.json" download="vocab-openapi.json" className="btn-ghost inline-block no-underline">
            Download openapi.json
          </a>{' '}
          <span className="text-sm text-slate-500">OpenAPI 3.1: import it into Postman, Insomnia, Bruno or any OpenAPI tool.</span>
        </p>

        {doc.tags.map((t) => (
          <section key={t.name}>
            <h2 id={tagId(t.name)}>{t.name}</h2>
            <div className="space-y-2">
              {ops
                .filter((o) => o.op.tags.includes(t.name))
                .map(({ path, method, op }) => (
                  <Endpoint key={op.operationId} path={path} method={method} op={op} />
                ))}
            </div>
          </section>
        ))}
      </article>
    </div>
  );
}

function Endpoint({ path, method, op }: { path: string; method: string; op: Operation }) {
  const body = op.requestBody && Object.entries(op.requestBody.content)[0];
  return (
    <details id={op.operationId} className="rounded-lg border border-slate-200 bg-white">
      <summary className="flex min-h-11 cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2.5">
        <span className="w-14 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-center font-mono text-xs font-semibold uppercase text-slate-700">{method}</span>
        <code className="break-all font-mono text-sm text-slate-900">{path}</code>
        <span className="text-sm text-slate-600">{op.summary}</span>
      </summary>
      <div className="space-y-3 border-t border-slate-100 px-3 py-3 text-sm">
        <p>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">{ACCESS_LABEL[op['x-access']]}</span>
        </p>
        {op.description?.split('\n\n').map((p) => (
          <p key={p} className="my-0">
            <Rich text={p} />
          </p>
        ))}
        {op.parameters && op.parameters.length > 0 && (
          <Table
            caption="Parameters"
            rows={op.parameters.map((p) => ({ name: p.name, where: p.in, type: typeOf(p.schema), required: p.required, notes: [p.description, limits(p.schema)].filter(Boolean).join(' · ') }))}
          />
        )}
        {body &&
          (body[1].schema.properties ? (
            <Table
              caption={`Body (${body[0]})`}
              rows={fields(body[1].schema).map((f) => ({ name: f.name, type: typeOf(f.s), required: f.required, notes: [f.s.description, limits(f.s)].filter(Boolean).join(' · ') }))}
            />
          ) : (
            <p className="my-0">
              <b>Body ({body[0]}):</b> {body[1].schema.description}
            </p>
          ))}
        <div>
          <b>Responses</b>
          <ul className="my-1">
            {Object.entries(op.responses).map(([code, r]) => (
              <li key={code}>
                <code>{code}</code> {r.description ?? (r.$ref?.endsWith('SignIn') ? 'Sign in first.' : 'Something went wrong on the server; the body has a requestId.')}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}

function Table({ caption, rows }: { caption: string; rows: { name: string; where?: string; type: string; required: boolean; notes: string }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="my-0 w-full text-left text-sm">
        <caption className="text-left font-semibold">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Type</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td className="whitespace-nowrap align-top">
                <code>{r.name}</code>
                {r.required && <span className="ml-1 text-xs text-red-700">required</span>}
                {r.where && <span className="block text-xs text-slate-500">in {r.where}</span>}
              </td>
              <td className="align-top font-mono text-xs">{r.type}</td>
              <td className="align-top text-slate-600">
                <Rich text={r.notes} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
