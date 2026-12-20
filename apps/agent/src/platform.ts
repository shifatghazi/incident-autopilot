import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fetchJson, serviceUrl, SHOP_SERVICES, urls, emitChange, type ShopServiceName, type FaultSpec } from '@autopilot/common';

/**
 * The agent and the chaos tool never talk to processes or pods directly; they
 * go through this interface. `LocalPlatform` drives the supervisor process,
 * `KubernetesPlatform` drives a real cluster with kubectl.
 */

export interface ServiceState {
  name: string;
  status: 'running' | 'crashloop' | 'starting' | 'stopped';
  version: string;
  revision: number;
  replicas: number;
  restarts: number;
  recentCrashes: number;
  canRollback: boolean;
}

export interface Platform {
  readonly kind: 'local' | 'kubernetes';
  services(): Promise<ServiceState[]>;
  deploy(service: string, change: { version?: string; env?: Record<string, string>; detail: string }, actor: string): Promise<void>;
  rollback(service: string, actor: string): Promise<void>;
  restart(service: string, actor: string): Promise<void>;
  scale(service: string, replicas: number, actor: string): Promise<void>;
  injectFault(service: string, fault: FaultSpec): Promise<void>;
  /** Return every service to its healthy baseline. Used between benchmark scenarios. */
  reset(): Promise<void>;
}

export class LocalPlatform implements Platform {
  readonly kind = 'local' as const;
  private base = urls.platform();

  services() {
    return fetchJson<ServiceState[]>(`${this.base}/services`);
  }
  async deploy(service: string, change: { version?: string; env?: Record<string, string>; detail: string }, actor: string) {
    await fetchJson(`${this.base}/services/${service}/deploy`, { body: { ...change, actor }, timeoutMs: 10_000 });
  }
  async rollback(service: string, actor: string) {
    await fetchJson(`${this.base}/services/${service}/rollback`, { body: { actor }, timeoutMs: 10_000 });
  }
  async restart(service: string, actor: string) {
    await fetchJson(`${this.base}/services/${service}/restart`, { body: { actor }, timeoutMs: 10_000 });
  }
  async scale(service: string, replicas: number, actor: string) {
    await fetchJson(`${this.base}/services/${service}/scale`, { body: { replicas, actor }, timeoutMs: 10_000 });
  }
  async injectFault(service: string, fault: FaultSpec) {
    await fetchJson(`${this.base}/services/${service}/fault`, { body: fault, timeoutMs: 5000 });
  }
  async reset() {
    await fetchJson(`${this.base}/reset`, { body: {}, timeoutMs: 30_000 });
  }
}

const exec = promisify(execFile);

/**
 * Kubernetes adapter. Each shop service is a Deployment named after the service
 * in namespace $K8S_NAMESPACE (default "shop"). Versions are image tags; the
 * shop image reads VERSION from the environment, so a "deploy" is `kubectl set env`.
 */
export class KubernetesPlatform implements Platform {
  readonly kind = 'kubernetes' as const;
  private ns = process.env.K8S_NAMESPACE ?? 'shop';

  private async kubectl(...args: string[]): Promise<string> {
    const { stdout } = await exec('kubectl', ['-n', this.ns, ...args], { timeout: 60_000 });
    return stdout;
  }

  async services(): Promise<ServiceState[]> {
    const deps = JSON.parse(await this.kubectl('get', 'deployments', '-o', 'json'));
    const pods = JSON.parse(await this.kubectl('get', 'pods', '-o', 'json'));
    return SHOP_SERVICES.map((s) => {
      const d = deps.items.find((x: any) => x.metadata.name === s.name);
      const container = d?.spec.template.spec.containers[0];
      const version = container?.env?.find((e: any) => e.name === 'VERSION')?.value ?? s.baselineVersion;
      const podStatuses = pods.items.filter((p: any) => p.metadata.labels?.app === s.name).flatMap((p: any) => p.status.containerStatuses ?? []);
      const restarts = podStatuses.reduce((a: number, c: any) => a + (c.restartCount ?? 0), 0);
      const crashloop = podStatuses.some((c: any) => c.state?.waiting?.reason === 'CrashLoopBackOff');
      const revision = Number(d?.metadata.annotations?.['deployment.kubernetes.io/revision'] ?? 1);
      return {
        name: s.name,
        status: crashloop ? 'crashloop' : (d?.status.readyReplicas ?? 0) > 0 ? 'running' : 'starting',
        version,
        revision,
        replicas: d?.spec.replicas ?? 0,
        restarts,
        recentCrashes: crashloop ? 3 : 0,
        canRollback: revision > 1,
      } satisfies ServiceState;
    });
  }

  async deploy(service: string, change: { version?: string; env?: Record<string, string>; detail: string }, actor: string) {
    const env = { ...(change.env ?? {}), ...(change.version ? { VERSION: change.version } : {}) };
    await this.kubectl('set', 'env', `deployment/${service}`, ...Object.entries(env).map(([k, v]) => `${k}=${v}`));
    await this.kubectl('annotate', `deployment/${service}`, `kubernetes.io/change-cause=${change.detail}`, '--overwrite');
    await emitChange({ service, kind: change.version ? 'deploy' : 'config', detail: `${change.version ? `version -> ${change.version}` : JSON.stringify(change.env)}: ${change.detail}`, actor });
  }
  async rollback(service: string, actor: string) {
    await this.kubectl('rollout', 'undo', `deployment/${service}`);
    await emitChange({ service, kind: 'rollback', detail: 'kubectl rollout undo', actor });
  }
  async restart(service: string, actor: string) {
    await this.kubectl('rollout', 'restart', `deployment/${service}`);
    await emitChange({ service, kind: 'restart', detail: 'kubectl rollout restart', actor });
  }
  async scale(service: string, replicas: number, actor: string) {
    await this.kubectl('scale', `deployment/${service}`, `--replicas=${replicas}`);
    await emitChange({ service, kind: 'scale', detail: `replicas -> ${replicas}`, actor });
  }
  async injectFault(service: string, fault: FaultSpec) {
    // Faults live in process memory; in Kubernetes they apply to the pod the Service routes to.
    await fetchJson(`${serviceUrl(service as ShopServiceName)}/_admin/fault`, { body: fault, timeoutMs: 5000 });
  }
  async reset() {
    for (const s of SHOP_SERVICES.filter((x) => !x.external)) {
      await this.kubectl('set', 'env', `deployment/${s.name}`, `VERSION=${s.baselineVersion}`, 'PAYMENTS_URL-');
      await this.kubectl('scale', `deployment/${s.name}`, '--replicas=1');
      await this.kubectl('rollout', 'restart', `deployment/${s.name}`);
    }
    await this.kubectl('rollout', 'restart', 'deployment/bank');
    await emitChange({ service: '*', kind: 'reset', detail: 'all services reset to baseline', actor: 'platform' });
  }
}

export function platformFromEnv(): Platform {
  return process.env.PLATFORM === 'kubernetes' ? new KubernetesPlatform() : new LocalPlatform();
}
