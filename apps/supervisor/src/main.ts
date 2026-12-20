import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  emitChange,
  fetchJson,
  HttpError,
  ports,
  Router,
  serve,
  serviceUrl,
  SHOP_SERVICES,
  type ShopServiceName,
} from '@autopilot/common';

/**
 * Local platform. Mimics the parts of Kubernetes the agent needs:
 * revisions (deploy / rollback), restarts, replica scaling and crash-loop
 * detection with exponential backoff. Every change is recorded as an event.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHOP_MAIN = path.join(ROOT, 'apps/shop/src/main.ts');

interface Revision {
  revision: number;
  version: string;
  env: Record<string, string>;
  detail: string;
}

interface Managed {
  name: ShopServiceName;
  port: number;
  revisions: Revision[];
  current: number; // index into revisions
  replicas: number;
  proc?: ChildProcess;
  expectedExit: boolean;
  crashTimes: number[];
  restarts: number;
  nextRevision: number;
  backoffTimer?: NodeJS.Timeout;
  startedAt?: number;
}

const managed = new Map<ShopServiceName, Managed>();

function freshState(name: ShopServiceName, port: number, baselineVersion: string): Managed {
  return {
    name,
    port,
    revisions: [{ revision: 1, version: baselineVersion, env: {}, detail: 'baseline' }],
    current: 0,
    replicas: 1,
    expectedExit: false,
    crashTimes: [],
    restarts: 0,
    nextRevision: 2,
  };
}

for (const s of SHOP_SERVICES) managed.set(s.name, freshState(s.name, s.port, s.baselineVersion));

function rev(m: Managed) {
  return m.revisions[m.current];
}

function status(m: Managed): 'running' | 'crashloop' | 'starting' | 'stopped' {
  const recent = m.crashTimes.filter((t) => Date.now() - t < 60_000);
  if (recent.length >= 3) return 'crashloop';
  if (!m.proc) return m.backoffTimer ? 'starting' : 'stopped';
  return 'running';
}

function startProc(m: Managed) {
  const r = rev(m);
  const child = spawn(process.execPath, ['--import', 'tsx', SHOP_MAIN], {
    cwd: ROOT,
    env: {
      ...process.env,
      SERVICE: m.name,
      PORT: String(m.port),
      VERSION: r.version,
      REPLICAS: String(m.replicas),
      QUIET: '1',
      ...r.env,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  m.proc = child;
  m.expectedExit = false;
  m.startedAt = Date.now();
  child.on('exit', (code, signal) => {
    if (m.proc !== child) return;
    m.proc = undefined;
    if (m.expectedExit) return;
    m.crashTimes.push(Date.now());
    m.crashTimes = m.crashTimes.filter((t) => Date.now() - t < 120_000);
    const n = m.crashTimes.filter((t) => Date.now() - t < 60_000).length;
    const delay = Math.min(1000 * 2 ** (n - 1), 8000);
    void emitChange({
      service: m.name,
      kind: 'crash',
      detail: `process exited (code=${code ?? 'null'} signal=${signal ?? 'none'}); restart #${m.restarts + 1} in ${delay}ms${n >= 3 ? ' — CrashLoopBackOff' : ''}`,
      actor: 'platform',
      revision: rev(m).revision,
    });
    m.backoffTimer = setTimeout(() => {
      m.backoffTimer = undefined;
      m.restarts++;
      startProc(m);
    }, delay);
  });
}

async function stopProc(m: Managed) {
  clearTimeout(m.backoffTimer);
  m.backoffTimer = undefined;
  const p = m.proc;
  if (!p) return;
  m.expectedExit = true;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => {
      p.kill('SIGKILL');
      resolve();
    }, 3000);
    p.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    p.kill('SIGTERM');
  });
  m.proc = undefined;
}

async function restart(m: Managed) {
  await stopProc(m);
  startProc(m);
}

function get(name: string): Managed {
  const m = managed.get(name as ShopServiceName);
  if (!m) throw new HttpError(404, `unknown service ${name}`);
  return m;
}

function describe(m: Managed) {
  const r = rev(m);
  return {
    name: m.name,
    status: status(m),
    version: r.version,
    revision: r.revision,
    env: r.env,
    replicas: m.replicas,
    restarts: m.restarts,
    recentCrashes: m.crashTimes.filter((t) => Date.now() - t < 60_000).length,
    canRollback: m.current > 0,
    history: m.revisions.map((x) => ({ revision: x.revision, version: x.version, detail: x.detail })),
  };
}

const router = new Router();
const actorOf = (b: any) => String(b?.actor ?? 'human');

router.get('/services', () => [...managed.values()].map(describe));
router.get('/services/:name', (req) => describe(get(req.params.name)));

router.post('/services/:name/deploy', async (req) => {
  const m = get(req.params.name);
  const cur = rev(m);
  const next: Revision = {
    revision: m.nextRevision++,
    version: req.body?.version ?? cur.version,
    env: { ...cur.env, ...(req.body?.env ?? {}) },
    detail: req.body?.detail ?? 'deploy',
  };
  m.revisions = m.revisions.slice(0, m.current + 1);
  m.revisions.push(next);
  m.current = m.revisions.length - 1;
  m.crashTimes = [];
  const kind = req.body?.version && req.body.version !== cur.version ? 'deploy' : 'config';
  const what = kind === 'deploy' ? `version ${cur.version} -> ${next.version}` : `config change ${JSON.stringify(req.body?.env ?? {})}`;
  await emitChange({ service: m.name, kind, detail: `${what} (revision ${next.revision}): ${next.detail}`, actor: actorOf(req.body), revision: next.revision });
  await restart(m);
  return describe(m);
});

router.post('/services/:name/rollback', async (req) => {
  const m = get(req.params.name);
  if (m.current === 0) throw new HttpError(409, `${m.name} has no previous revision to roll back to`);
  const from = rev(m);
  m.current -= 1;
  const to = rev(m);
  m.crashTimes = [];
  await emitChange({
    service: m.name,
    kind: 'rollback',
    detail: `rolled back revision ${from.revision} (${from.version}) -> revision ${to.revision} (${to.version})`,
    actor: actorOf(req.body),
    revision: to.revision,
  });
  await restart(m);
  return describe(m);
});

router.post('/services/:name/restart', async (req) => {
  const m = get(req.params.name);
  m.crashTimes = [];
  await emitChange({ service: m.name, kind: 'restart', detail: 'rolling restart', actor: actorOf(req.body), revision: rev(m).revision });
  await restart(m);
  return describe(m);
});

router.post('/services/:name/scale', async (req) => {
  const m = get(req.params.name);
  const n = Number(req.body?.replicas);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new HttpError(400, 'replicas must be an integer between 1 and 10');
  const before = m.replicas;
  m.replicas = n;
  await emitChange({ service: m.name, kind: 'scale', detail: `replicas ${before} -> ${n}`, actor: actorOf(req.body), revision: rev(m).revision });
  await fetchJson(serviceUrl(m.name) + '/_admin/capacity', { body: { replicas: n }, timeoutMs: 2000 }).catch(() => undefined);
  return describe(m);
});

router.post('/services/:name/fault', async (req) => {
  const m = get(req.params.name);
  return fetchJson(serviceUrl(m.name) + '/_admin/fault', { body: req.body ?? {}, timeoutMs: 2000 });
});

router.post('/reset', async () => {
  await Promise.all([...managed.values()].map((m) => stopProc(m)));
  for (const s of SHOP_SERVICES) {
    const old = managed.get(s.name)!;
    const fresh = freshState(s.name, s.port, s.baselineVersion);
    fresh.nextRevision = old.nextRevision;
    fresh.revisions[0].revision = old.nextRevision;
    fresh.nextRevision++;
    managed.set(s.name, fresh);
    startProc(fresh);
  }
  await emitChange({ service: '*', kind: 'reset', detail: 'all services reset to baseline', actor: 'platform' });
  return { ok: true };
});

for (const m of managed.values()) startProc(m);

const shutdown = async () => {
  await Promise.all([...managed.values()].map((m) => stopProc(m)));
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await serve(router, ports.platform, { name: 'platform' });
