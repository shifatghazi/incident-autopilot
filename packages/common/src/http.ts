import http from 'node:http';

/** Minimal JSON HTTP server and client helpers (no framework, no extra dependencies). */

export interface Req {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  body: any;
}

export interface Res {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

export type Handler = (req: Req) => Promise<Res | unknown> | Res | unknown;

interface Route {
  method: string;
  parts: string[];
  handler: Handler;
}

export class Router {
  private routes: Route[] = [];

  on(method: string, pattern: string, handler: Handler): this {
    this.routes.push({ method: method.toUpperCase(), parts: split(pattern), handler });
    return this;
  }
  get(p: string, h: Handler) { return this.on('GET', p, h); }
  post(p: string, h: Handler) { return this.on('POST', p, h); }
  delete(p: string, h: Handler) { return this.on('DELETE', p, h); }

  match(method: string, path: string): { handler: Handler; params: Record<string, string> } | undefined {
    const parts = split(path);
    for (const r of this.routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const p = r.parts[i];
        if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parts[i]);
        else if (p !== parts[i]) { ok = false; break; }
      }
      if (ok) return { handler: r.handler, params };
    }
    return undefined;
  }
}

function split(p: string): string[] {
  return p.split('/').filter(Boolean);
}

export function isRes(x: unknown): x is Res {
  return typeof x === 'object' && x !== null && 'status' in x && typeof (x as Res).status === 'number';
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
    req.on('error', reject);
  });
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const payload = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    ...headers,
  });
  res.end(payload);
}

/** Start an HTTP server for a router. `wrap` lets callers add middleware (e.g. tracing). */
export function serve(
  router: Router,
  port: number,
  opts: { name: string; wrap?: (req: Req, run: () => Promise<Res>) => Promise<Res>; quiet?: boolean } = { name: 'server' },
): Promise<http.Server> {
  const server = http.createServer(async (raw, res) => {
    if (raw.method === 'OPTIONS') return sendJson(res, 204, undefined);
    const url = new URL(raw.url ?? '/', 'http://localhost');
    const m = router.match(raw.method ?? 'GET', url.pathname);
    if (!m) return sendJson(res, 404, { error: `no route ${raw.method} ${url.pathname}` });
    let body: any;
    try {
      body = await readBody(raw);
    } catch {
      return sendJson(res, 400, { error: 'bad body' });
    }
    const req: Req = { method: raw.method ?? 'GET', path: url.pathname, params: m.params, query: url.searchParams, headers: raw.headers, body };
    const run = async (): Promise<Res> => {
      try {
        const out = await m.handler(req);
        return isRes(out) ? out : { status: 200, body: out };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
        return { status: 500, body: { error: (e as Error).message } };
      }
    };
    const result = opts.wrap ? await opts.wrap(req, run) : await run();
    sendJson(res, result.status, result.body, result.headers);
  });
  server.keepAliveTimeout = 5000;
  return new Promise((resolve) => {
    server.listen(port, '0.0.0.0', () => {
      if (!opts.quiet) console.log(`[${opts.name}] listening on :${port}`);
      resolve(server);
    });
  });
}

export class FetchError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
  }
}

/** fetch + JSON + timeout. Throws FetchError on non-2xx, Error('timeout') on timeout. */
export async function fetchJson<T = any>(
  url: string,
  opts: { method?: string; body?: unknown; timeoutMs?: number; headers?: Record<string, string> } = {},
): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 5000);
  try {
    const res = await fetch(url, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: any = text;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      /* plain text */
    }
    if (!res.ok) {
      const msg = typeof data === 'object' && data?.error ? data.error : `HTTP ${res.status}`;
      throw new FetchError(res.status, msg, data);
    }
    return data as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error(`timeout after ${opts.timeoutMs ?? 5000}ms calling ${url}`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
