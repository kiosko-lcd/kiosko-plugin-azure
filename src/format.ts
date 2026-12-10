/**
 * The words: each finding as a short line ("api: 12 5xx errors in 15 min"),
 * each state and each problem, in the plugin's five languages. Azure's own
 * names (apps, rules) are shown as they are.
 */
import type { Localized } from '@kiosko/sdk';
import { each, fill, L, langOf, nf, pick } from './i18n.ts';
import type { EnvState, Finding, Problem } from './types.ts';

/** One and other: the plural, where the language has one. */
const P = (one: Localized, other: Localized) => ({ one, other });

const LINES = {
  errors: P(
    L('{who}: 1 5xx error in 15 min', '{who}: 1 error 5xx en 15 min', '{who}: 1 5xx-Fehler in 15 Min.', '{who}：15 分钟内 1 个 5xx 错误', '{who}：15 分鐘內 1 個 5xx 錯誤'),
    L('{who}: {n} 5xx errors in 15 min', '{who}: {n} errores 5xx en 15 min', '{who}: {n} 5xx-Fehler in 15 Min.', '{who}：15 分钟内 {n} 个 5xx 错误', '{who}：15 分鐘內 {n} 個 5xx 錯誤'),
  ),
  restarts: P(
    L('{who}: restarted once in 15 min', '{who}: 1 reinicio en 15 min', '{who}: 1 Neustart in 15 Min.', '{who}：15 分钟内重启 1 次', '{who}：15 分鐘內重啟 1 次'),
    L('{who}: {n} restarts in 15 min', '{who}: {n} reinicios en 15 min', '{who}: {n} Neustarts in 15 Min.', '{who}：15 分钟内重启 {n} 次', '{who}：15 分鐘內重啟 {n} 次'),
  ),
  replicas: L('{who}: {n} of {m} replicas', '{who}: {n} de {m} réplicas', '{who}: {n} von {m} Replikaten', '{who}：副本 {n}/{m}', '{who}：副本 {n}/{m}'),
  replicasNone: L('{who}: no replicas running', '{who}: sin réplicas en marcha', '{who}: kein Replikat läuft', '{who}：没有运行中的副本', '{who}：沒有執行中的副本'),
  revision: L('{who}: revision not healthy', '{who}: la revisión no está sana', '{who}: Revision nicht gesund', '{who}：修订版不正常', '{who}：修訂版不正常'),
  failed: L('{who}: failed', '{who}: con fallo', '{who}: fehlgeschlagen', '{who}：失败', '{who}：失敗'),
  degraded: L('{who}: degraded', '{who}: degradado', '{who}: beeinträchtigt', '{who}：性能下降', '{who}：效能降低'),
  stopped: L('{who}: stopped', '{who}: parado', '{who}: gestoppt', '{who}：已停止', '{who}：已停止'),
  provisioning: L('{who}: deployment failed', '{who}: falló su despliegue', '{who}: Bereitstellung fehlgeschlagen', '{who}：部署失败', '{who}：部署失敗'),
  unavailable: L('{who}: unavailable', '{who}: no disponible', '{who}: nicht verfügbar', '{who}：不可用', '{who}：無法使用'),
  gateway: P(
    L('{who}: 1 backend down', '{who}: 1 backend caído', '{who}: 1 Backend ausgefallen', '{who}：1 个后端异常', '{who}：1 個後端異常'),
    L('{who}: {n} backends down', '{who}: {n} backends caídos', '{who}: {n} Backends ausgefallen', '{who}：{n} 个后端异常', '{who}：{n} 個後端異常'),
  ),
  gatewayFailed: L('{who}: {n} failed requests in 15 min', '{who}: {n} peticiones fallidas en 15 min', '{who}: {n} fehlgeschlagene Anfragen in 15 Min.', '{who}：15 分钟内 {n} 个请求失败', '{who}：15 分鐘內 {n} 個請求失敗'),
  redisMemory: L('{who}: memory at {n} %', '{who}: memoria al {n} %', '{who}: Speicher bei {n} %', '{who}：内存 {n}%', '{who}：記憶體 {n}%'),
  redisLoad: L('{who}: load at {n} %', '{who}: carga al {n} %', '{who}: Last bei {n} %', '{who}：负载 {n}%', '{who}：負載 {n}%'),
  alert: L('Sev{n} alert: {text}', 'Alerta Sev{n}: {text}', 'Sev{n}-Alarm: {text}', 'Sev{n} 警报：{text}', 'Sev{n} 警報：{text}'),
  probeStatus: L('{who}: HTTP {n}, expected {m}', '{who}: HTTP {n}, se esperaba {m}', '{who}: HTTP {n}, erwartet {m}', '{who}：HTTP {n}，应为 {m}', '{who}：HTTP {n}，應為 {m}'),
  probeSlow: L('{who}: {s} s to answer', '{who}: tarda {s} s', '{who}: {s} s Antwortzeit', '{who}：响应用了 {s} 秒', '{who}：回應花了 {s} 秒'),
  probeDown: L('{who}: no answer ({why})', '{who}: no responde ({why})', '{who}: keine Antwort ({why})', '{who}：无响应（{why}）', '{who}：無回應（{why}）'),
  notFound: L('No subscription “{text}”', 'No hay ninguna suscripción «{text}»', 'Kein Abonnement „{text}“', '找不到订阅“{text}”', '找不到訂閱「{text}」'),
  empty: L('Nothing to watch here', 'Nada que vigilar aquí', 'Hier gibt es nichts zu überwachen', '这里没有可监视的资源', '這裡沒有可監看的資源'),
};

const WHY: Record<string, Localized> = {
  timeout: L('timed out', 'tiempo agotado', 'Zeitüberschreitung', '超时', '逾時'),
  dns: L('name not found', 'nombre no encontrado', 'Name nicht gefunden', '域名无法解析', '網域無法解析'),
  refused: L('refused', 'rechazada', 'abgelehnt', '连接被拒绝', '連線被拒'),
  reset: L('cut off', 'cortada', 'abgebrochen', '连接中断', '連線中斷'),
  tls: L('certificate', 'certificado', 'Zertifikat', '证书错误', '憑證錯誤'),
  error: L('error', 'error', 'Fehler', '错误', '錯誤'),
};

/** A finding as a line, in a language (`lang`, one of the plugin's) with its locale's numbers. */
export function findingText(f: Finding, locale: string): string {
  const lang = langOf(locale);
  const n = f.n ?? 0;
  const num = (x: number) => nf(locale).format(x);
  const vars: Record<string, string> = { who: f.who ?? '', n: num(n), m: num(f.m ?? 0), text: f.text ?? '' };
  const pl = (p: { one: Localized; other: Localized }) => pick(n === 1 ? p.one : p.other, lang);
  let line: string;
  switch (f.kind) {
    case 'errors':
      line = pl(LINES.errors);
      break;
    case 'restarts':
      line = pl(LINES.restarts);
      break;
    case 'replicas':
      line = pick(n === 0 ? LINES.replicasNone : LINES.replicas, lang);
      break;
    case 'revision':
      line = pick(LINES.revision, lang);
      break;
    case 'app-state':
      line = pick(/degrad/i.test(f.text ?? '') ? LINES.degraded : LINES.failed, lang);
      break;
    case 'stopped':
      line = pick(LINES.stopped, lang);
      break;
    case 'provisioning':
      line = pick(LINES.provisioning, lang);
      break;
    case 'health':
      line = pick(/degrad/i.test(f.text ?? '') ? LINES.degraded : LINES.unavailable, lang);
      break;
    case 'gateway':
      line = pl(LINES.gateway);
      break;
    case 'gateway-failed':
      line = pick(LINES.gatewayFailed, lang);
      break;
    case 'redis-memory':
      line = pick(LINES.redisMemory, lang);
      break;
    case 'redis-load':
      line = pick(LINES.redisLoad, lang);
      break;
    case 'alert':
      line = pick(LINES.alert, lang);
      break;
    case 'probe-status':
      line = pick(LINES.probeStatus, lang);
      break;
    case 'probe-slow':
      line = pick(LINES.probeSlow, lang);
      vars.s = nf(locale, 1).format(Math.round(n / 100) / 10);
      break;
    case 'probe-down':
      line = pick(LINES.probeDown, lang);
      vars.why = pick(WHY[f.text ?? 'error'] ?? WHY.error!, lang);
      break;
    case 'not-found':
      line = pick(LINES.notFound, lang);
      break;
    case 'empty':
      line = pick(LINES.empty, lang);
      break;
    default:
      line = f.text ?? '';
  }
  // "Redis: memory at 92 %": with no name, no colon either.
  if (!f.who) line = line.replace(/^\{who\}[:：]\s*/, '');
  return fill(line, vars);
}

/** The same, in every language (for alerts, painted in the screen's language). */
export const findingTexts = (f: Finding): Localized => each((_, locale) => findingText(f, locale));

export const STATE_WORDS: Record<EnvState | 'signed-out' | 'no-az', Localized> = {
  ok: L('All good', 'Todo bien', 'Alles gut', '一切正常', '一切正常'),
  warn: L('Attention', 'Atención', 'Achtung', '需注意', '需注意'),
  down: L('Down', 'Caído', 'Ausfall', '故障', '故障'),
  stopped: L('Stopped', 'Parado', 'Gestoppt', '已停止', '已停止'),
  unknown: L('No data yet', 'Sin datos aún', 'Noch keine Daten', '尚无数据', '尚無資料'),
  'signed-out': L('Signed out', 'Sin sesión', 'Abgemeldet', '未登录', '未登入'),
  'no-az': L('No Azure CLI', 'Sin Azure CLI', 'Keine Azure CLI', '未找到 Azure CLI', '找不到 Azure CLI'),
};

export const PROBLEMS: Record<Problem, Localized> = {
  'signed-out': L('Sign in with az login', 'Inicia sesión con az login', 'Mit az login anmelden', '请运行 az login 登录', '請執行 az login 登入'),
  'no-az': L('Install the Azure CLI (az)', 'Instala Azure CLI (az)', 'Azure CLI (az) installieren', '请安装 Azure CLI (az)', '請安裝 Azure CLI (az)'),
  'az-failed': L('az failed: try az login', 'az falló: prueba az login', 'az fehlgeschlagen: az login versuchen', 'az 运行失败：试试 az login', 'az 執行失敗：試試 az login'),
  network: L('No connection to Azure', 'Sin conexión con Azure', 'Keine Verbindung zu Azure', '无法连接 Azure', '無法連線 Azure'),
  throttled: L('Azure asked to wait', 'Azure pide esperar', 'Azure bittet zu warten', 'Azure 要求稍后再试', 'Azure 要求稍後再試'),
  forbidden: L('No permission to read (Reader role)', 'Sin permiso de lectura (rol Lector)', 'Keine Leseberechtigung (Rolle Leser)', '无读取权限（需要“读者”角色）', '無讀取權限（需要「讀者」角色）'),
  error: L('Azure answered with an error', 'Azure respondió con un error', 'Azure meldete einen Fehler', 'Azure 返回了错误', 'Azure 回傳了錯誤'),
};

/** Problems that leave the lights saying nothing: no sign-in, no az. */
export const BLINDING: Problem[] = ['signed-out', 'no-az', 'az-failed'];

export const T = {
  checked: L('checked {time}', 'comprobado {time}', 'geprüft {time}', '{time} 检查', '{time} 檢查'),
  stale: L('data from {ago}', 'datos de {ago}', 'Daten von {ago}', '数据来自{ago}', '資料來自{ago}'),
  apps: L('{n} of {m} apps running', '{n} de {m} apps en marcha', '{n} von {m} Apps laufen', '{m} 个应用中 {n} 个运行中', '{m} 個應用程式中 {n} 個執行中'),
  resources: L('{n} resources', '{n} recursos', '{n} Ressourcen', '{n} 个资源', '{n} 個資源'),
  noApps: L('No container apps', 'Sin container apps', 'Keine Container Apps', '没有容器应用', '沒有容器應用程式'),
  noAlerts: L('No alerts firing', 'Ninguna alerta disparada', 'Keine Alarme aktiv', '没有触发的警报', '沒有觸發的警報'),
  noEnvs: L('No Azure subscriptions', 'Sin suscripciones de Azure', 'Keine Azure-Abonnements', '没有 Azure 订阅', '沒有 Azure 訂閱'),
  allOk: L('Nothing wrong', 'Nada que señalar', 'Nichts auffällig', '没有异常', '沒有異常'),
  tapBack: L('Tap to go back', 'Toca para volver', 'Tippen zum Zurückgehen', '轻触返回', '輕觸返回'),
  more: L('+{n} more', '+{n} más', '+{n} weitere', '另有 {n} 项', '另有 {n} 項'),
};

export const fillT = (text: Localized, locale: string, vars: Record<string, string>) => fill(pick(text, langOf(locale)), vars);
