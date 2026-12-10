/**
 * What the `azure/status` source hands its widgets: plain data (it crosses
 * between threads and processes by copy), the words left to the widgets so
 * every screen paints it in its own language.
 */

/** How an environment is: the traffic light. */
export type EnvState = 'ok' | 'warn' | 'down' | 'stopped' | 'unknown';

/** Something wrong across a whole read: no Azure CLI, its sign-in gone, no network, Azure asking to wait. */
export type Problem = 'no-az' | 'signed-out' | 'az-failed' | 'network' | 'throttled' | 'forbidden' | 'error';

export type Level = 'alert' | 'warn' | 'info';

/**
 * One thing worth saying about an environment. `kind` picks the sentence
 * (format.ts), `who` is the short name of what it is about, `n` and `m` its
 * numbers.
 */
export interface Finding {
  level: Level;
  kind: FindingKind;
  who?: string;
  n?: number;
  m?: number;
  /** A word of Azure's own (a state, an alert rule's name), shown as it is. */
  text?: string;
}

export type FindingKind =
  | 'errors' // n 5xx answers in the window
  | 'restarts' // n restarts in the window
  | 'replicas' // n replicas of m at least
  | 'revision' // the active revision isn't healthy (text: its state)
  | 'app-state' // the app's own state (text: Failed, Degraded…)
  | 'stopped' // an app or a VM stopped
  | 'provisioning' // a resource whose provisioning failed (text)
  | 'health' // Resource Health says Unavailable or Degraded (text)
  | 'gateway' // n unhealthy backends of an application gateway (m healthy)
  | 'gateway-failed' // n failed requests at the gateway
  | 'redis-load' // n % server load
  | 'redis-memory' // n % memory used
  | 'alert' // a firing Azure Monitor alert (text: its rule; n: its severity)
  | 'probe-status' // a URL answered n (m expected)
  | 'probe-slow' // a URL took n ms
  | 'probe-down' // a URL didn't answer (text: why)
  | 'empty' // nothing found in this subscription (text: its name)
  | 'not-found'; // no subscription by that name or id

/** A container app as the widgets list it. */
export interface AppStatus {
  name: string;
  /** Without the prefix it shares with its siblings: "api" for "acme-pro-app-api". */
  short: string;
  level: Level | 'ok' | 'stopped';
  /** Running, Stopped, Failed… (Azure's runningStatus) */
  running?: string;
  replicas?: number;
  minReplicas?: number;
  maxReplicas?: number;
  /** 5xx answers in the last window, when the metrics are in. */
  errors?: number;
  requests?: number;
  restarts?: number;
  /** The active revision's health: Healthy, Unhealthy, None… */
  revisionHealth?: string;
}

/** An Azure Monitor alert that is firing. */
export interface FiredAlert {
  id: string;
  /** The rule's name. */
  rule: string;
  /** 0 (critical) … 4 (verbose). */
  severity: number;
  /** The resource it is about, by its short name. */
  target?: string;
  /** Since when (epoch ms). */
  since: number;
  /** Stateful alerts resolve themselves; stateless ones (logs, activity log) stay "fired" until someone closes them. */
  stateful: boolean;
  service?: string;
  level: Level;
}

export interface EnvStatus {
  /** The subscription's id (stable), or the option's text when it was not found. */
  key: string;
  /** PRO, PRE… */
  label: string;
  /** The subscription's name. */
  name: string;
  important: boolean;
  state: EnvState;
  /** Most serious first. */
  findings: Finding[];
  apps: AppStatus[];
  alerts: FiredAlert[];
  /** Resources it watches, and how many container apps run of how many. */
  resources: number;
  running: number;
  /** When its status, its metrics and its Resource Health were last read. */
  checkedAt?: number;
  metricsAt?: number;
  healthAt?: number;
}

export interface StatusData {
  /** When this read ended. */
  at: number;
  /** The last read that reached Azure. */
  okAt?: number;
  problem?: Problem;
  /** Until when Azure asked to wait (429). */
  retryAt?: number;
  envs: EnvStatus[];
  /** The subscriptions the sign-in sees, for the options' choices. */
  subscriptions: { id: string; name: string; enabled: boolean }[];
  /** True for sample data. */
  demo?: boolean;
}

/** What `azure/watch` keeps and raises. */
export interface WatchData {
  /** Alerts raised, by environment key. */
  raised: RaisedAlert[];
}

export interface RaisedAlert {
  key: string;
  label: string;
  kind: 'down' | 'warn' | 'recovered' | 'signed-out';
  since: number;
  /** The findings to say, most serious first (a copy, at most three). */
  findings: Finding[];
  /** For a recovery: how long it was down. */
  forMs?: number;
}
