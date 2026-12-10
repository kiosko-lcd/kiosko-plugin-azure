/**
 * `azure/status`: every few minutes, each environment's traffic light and
 * what is wrong in it, read only from Azure Resource Manager with the Azure
 * CLI's sign-in (collect.ts). It runs only while a widget of the plugin can
 * come on a panel, or while the alerts' source (`azure/watch`) runs in the
 * background because the user turned it on.
 */
import { defineSource, t, type Infer } from '@kiosko/sdk';
import { type Thresholds } from './assess.ts';
import { collect, type CollectOptions } from './collect.ts';
import { demoStatus } from './demo.ts';
import { L } from './i18n.ts';
import type { StatusData } from './types.ts';

export const STATUS = 'azure/status';

const envItem = t.object({
  subscription: t.string({
    label: L('Subscription', 'Suscripción', 'Abonnement', '订阅', '訂閱'),
    help: L('Its name or its id, as `az account list` shows them.', 'Su nombre o su id, como los muestra `az account list`.', 'Name oder ID, wie `az account list` sie zeigt.', '订阅名称或 ID，与 `az account list` 显示的一致。', '訂閱名稱或 ID，與 `az account list` 顯示的一致。'),
    choices: { source: STATUS, list: 'subscriptions' },
  }),
  label: t.string({
    label: L('Label', 'Etiqueta', 'Kürzel', '标签', '標籤'),
    placeholder: 'PRO',
    help: L('A few letters for the panel. Empty: from its name (PRO, PRE, DEV…).', 'Unas pocas letras para el panel. Vacío: por su nombre (PRO, PRE, DEV…).', 'Ein paar Buchstaben für das Panel. Leer: aus dem Namen (PRO, PRE, DEV …).', '面板上显示的几个字母。留空：根据名称推断（PRO、PRE、DEV…）。', '面板上顯示的幾個字母。留空：依名稱推斷（PRO、PRE、DEV…）。'),
  }),
  importance: t.enum(['auto', 'high', 'normal'], {
    label: L('Importance', 'Importancia', 'Wichtigkeit', '重要性', '重要性'),
    help: L(
      'Important: what stops the service turns it red, and its alerts reach every screen. Normal: amber at most. Automatic: important if its name says production.',
      'Importante: lo que para el servicio lo pone en rojo y sus avisos llegan a todas las pantallas. Normal: ámbar como mucho. Automática: importante si su nombre dice producción.',
      'Wichtig: Was den Dienst stoppt, färbt es rot, und seine Hinweise erreichen jeden Bildschirm. Normal: höchstens gelb. Automatisch: wichtig, wenn der Name Produktion sagt.',
      '重要：导致服务中断的问题会显示为红色，并在所有屏幕上提醒。普通：最多显示为琥珀色。自动：名称表明是生产环境时视为重要。',
      '重要：導致服務中斷的問題會顯示為紅色，並在所有螢幕上提醒。普通：最多顯示為琥珀色。自動：名稱表明是正式環境時視為重要。',
    ),
    labels: {
      auto: L('Automatic', 'Automática', 'Automatisch', '自动', '自動'),
      high: L('Important (production)', 'Importante (producción)', 'Wichtig (Produktion)', '重要（生产环境）', '重要（正式環境）'),
      normal: L('Normal', 'Normal', 'Normal', '普通', '普通'),
    },
  }),
  stopped: t.enum(['warn', 'ok', 'alert'], {
    label: L('Stopped apps and VMs', 'Apps y VM paradas', 'Gestoppte Apps und VMs', '已停止的应用和虚拟机', '已停止的應用程式和虛擬機'),
    help: L(
      'Normal: for an environment stopped on purpose (at night, to save): with every app stopped it shows Stopped, in grey, and what follows from it doesn’t count.',
      'Normal: para un entorno que se para a propósito (de noche, para ahorrar): con todas las apps paradas sale Parado, en gris, y lo que se deriva de ello no cuenta.',
      'Normal: für eine absichtlich gestoppte Umgebung (nachts, zum Sparen): Sind alle Apps gestoppt, zeigt sie grau „Gestoppt“, und was daraus folgt, zählt nicht.',
      '普通：适用于有意停止的环境（夜间省钱）：所有应用都停止时显示灰色“已停止”，由此引起的问题不计入。',
      '普通：適用於刻意停止的環境（夜間省錢）：所有應用程式都停止時顯示灰色「已停止」，由此引起的問題不計入。',
    ),
    labels: {
      warn: L('Attention (amber)', 'Atención (ámbar)', 'Achtung (gelb)', '需注意（琥珀色）', '需注意（琥珀色）'),
      ok: L('Normal', 'Normal', 'Normal', '正常', '正常'),
      alert: L('Down (red)', 'Caído (rojo)', 'Ausfall (rot)', '故障（红色）', '故障（紅色）'),
    },
  }),
});

const probeItem = t.object({
  url: t.string({ format: 'url', risk: 'network', placeholder: 'https://www.example.com/health', label: L('URL', 'URL', 'URL', '网址', '網址') }),
  label: t.string({ label: L('Name', 'Nombre', 'Name', '名称', '名稱'), placeholder: 'web', help: L('Empty: its address.', 'Vacío: su dirección.', 'Leer: die Adresse.', '留空：使用其地址。', '留空：使用其位址。') }),
  env: t.string({
    label: L('Environment', 'Entorno', 'Umgebung', '环境', '環境'),
    placeholder: 'PRO',
    help: L('The label of the environment it belongs to. Empty: the first.', 'La etiqueta del entorno al que pertenece. Vacío: el primero.', 'Das Kürzel der Umgebung, zu der sie gehört. Leer: die erste.', '所属环境的标签。留空：第一个环境。', '所屬環境的標籤。留空：第一個環境。'),
    choices: { source: STATUS, list: 'labels' },
  }),
  expect: t.integer({ default: 200, min: 100, max: 599, label: L('Expected status', 'Código esperado', 'Erwarteter Status', '期望状态码', '期望狀態碼') }),
  slowMs: t.duration({ default: 3000, label: L('Slow after', 'Lenta a partir de', 'Langsam ab', '慢于此值视为缓慢', '慢於此值視為緩慢'), help: L('0: never slow.', '0: nunca lenta.', '0: nie langsam.', '0：从不视为缓慢。', '0：從不視為緩慢。') }),
});

const SEVERITIES = ['sev0', 'sev1', 'sev2', 'sev3', 'sev4'] as const;

export const statusOptions = t.object({
  environments: t.list(envItem, {
    label: L('Environments', 'Entornos', 'Umgebungen', '环境', '環境'),
    help: L(
      'Empty: every enabled subscription the Azure CLI’s sign-in sees, labelled by its name.',
      'Vacío: todas las suscripciones habilitadas que ve la sesión de Azure CLI, etiquetadas por su nombre.',
      'Leer: alle aktivierten Abonnements, die die Anmeldung der Azure CLI sieht, nach ihrem Namen benannt.',
      '留空：Azure CLI 登录可见的所有已启用订阅，按名称加标签。',
      '留空：Azure CLI 登入可見的所有已啟用訂閱，依名稱加標籤。',
    ),
  }),
  ignore: t.filter({
    label: L('Leave out', 'Dejar fuera', 'Auslassen', '忽略', '忽略'),
    help: L(
      'Resources, resource types or alert rules not to watch, by name or pattern: a test VM, microsoft.compute/virtualmachines, *-cpu-alert.',
      'Recursos, tipos de recurso o reglas de alerta que no vigilar, por nombre o patrón: una VM de pruebas, microsoft.compute/virtualmachines, *-cpu-alert.',
      'Ressourcen, Ressourcentypen oder Alarmregeln, die nicht überwacht werden, nach Name oder Muster: eine Test-VM, microsoft.compute/virtualmachines, *-cpu-alert.',
      '不监视的资源、资源类型或警报规则，按名称或模式：测试虚拟机、microsoft.compute/virtualmachines、*-cpu-alert。',
      '不監看的資源、資源類型或警報規則，依名稱或模式：測試虛擬機、microsoft.compute/virtualmachines、*-cpu-alert。',
    ),
  }),
  errorsWarn: t.integer({ default: 5, min: 0, max: 100_000, label: L('5xx errors: amber from', 'Errores 5xx: ámbar desde', '5xx-Fehler: gelb ab', '5xx 错误：琥珀色起点', '5xx 錯誤：琥珀色起點'), help: L('In 15 minutes, per container app. 0: never.', 'En 15 minutos, por container app. 0: nunca.', 'In 15 Minuten, pro Container App. 0: nie.', '每个容器应用 15 分钟内的数量。0：从不。', '每個容器應用程式 15 分鐘內的數量。0：從不。') }),
  errorsAlert: t.integer({ default: 50, min: 0, max: 100_000, label: L('5xx errors: red from', 'Errores 5xx: rojo desde', '5xx-Fehler: rot ab', '5xx 错误：红色起点', '5xx 錯誤：紅色起點') }),
  restartsWarn: t.integer({ default: 1, min: 0, max: 1000, label: L('Restarts: amber from', 'Reinicios: ámbar desde', 'Neustarts: gelb ab', '重启：琥珀色起点', '重啟：琥珀色起點'), help: L('In 15 minutes, per container app. 0: never.', 'En 15 minutos, por container app. 0: nunca.', 'In 15 Minuten, pro Container App. 0: nie.', '每个容器应用 15 分钟内的次数。0：从不。', '每個容器應用程式 15 分鐘內的次數。0：從不。') }),
  restartsAlert: t.integer({ default: 5, min: 0, max: 1000, label: L('Restarts: red from', 'Reinicios: rojo desde', 'Neustarts: rot ab', '重启：红色起点', '重啟：紅色起點') }),
  redisWarn: t.integer({ default: 80, min: 0, max: 100, unit: '%', label: L('Redis: amber from', 'Redis: ámbar desde', 'Redis: gelb ab', 'Redis：琥珀色起点', 'Redis：琥珀色起點'), help: L('Its server load or memory used.', 'Su carga o su memoria usada.', 'Seine Serverlast oder der belegte Speicher.', '服务器负载或已用内存。', '伺服器負載或已用記憶體。') }),
  redisAlert: t.integer({ default: 95, min: 0, max: 100, unit: '%', label: L('Redis: red from', 'Redis: rojo desde', 'Redis: rot ab', 'Redis：红色起点', 'Redis：紅色起點') }),
  maxSeverity: t.enum(SEVERITIES, {
    default: 'sev3',
    label: L('Azure Monitor alerts up to', 'Alertas de Azure Monitor hasta', 'Azure-Monitor-Alarme bis', 'Azure Monitor 警报级别上限', 'Azure Monitor 警報級別上限'),
    help: L('Sev0–Sev1 turn it red, Sev2 amber; Sev3–Sev4 are only listed.', 'Sev0–Sev1 ponen rojo, Sev2 ámbar; Sev3–Sev4 solo se listan.', 'Sev0–Sev1 färben rot, Sev2 gelb; Sev3–Sev4 werden nur aufgelistet.', 'Sev0–Sev1 显示红色，Sev2 琥珀色；Sev3–Sev4 仅列出。', 'Sev0–Sev1 顯示紅色，Sev2 琥珀色；Sev3–Sev4 僅列出。'),
    labels: { sev0: 'Sev0', sev1: 'Sev1', sev2: 'Sev2', sev3: 'Sev3', sev4: 'Sev4' },
  }),
  statelessMs: t.duration({
    default: 60 * 60_000,
    label: L('Alerts that don’t resolve count for', 'Las alertas que no se resuelven cuentan durante', 'Alarme, die sich nicht auflösen, zählen', '不会自动解除的警报计入时长', '不會自動解除的警報計入時長'),
    help: L(
      'Log and activity log alerts stay “fired” until someone closes them. 0: until then.',
      'Las alertas de logs y del registro de actividad siguen «disparadas» hasta que alguien las cierra. 0: hasta entonces.',
      'Log- und Aktivitätsprotokoll-Alarme bleiben „ausgelöst“, bis sie jemand schließt. 0: bis dahin.',
      '日志和活动日志警报会一直保持“已触发”，直到有人关闭。0：一直计入。',
      '記錄和活動記錄警報會一直保持「已觸發」，直到有人關閉。0：一直計入。',
    ),
  }),
  probes: t.list(probeItem, {
    label: L('Your URLs', 'Tus URL', 'Deine URLs', '你的网址', '你的網址'),
    help: L('Asked once per check, without following redirects.', 'Se piden una vez por comprobación, sin seguir redirecciones.', 'Einmal pro Prüfung abgefragt, ohne Weiterleitungen zu folgen.', '每次检查请求一次，不跟随重定向。', '每次檢查請求一次，不跟隨重新導向。'),
  }),
  azBin: t.string({
    default: 'az',
    format: 'path',
    risk: 'exec',
    advanced: true,
    label: L('az command', 'Comando az', 'az-Befehl', 'az 命令', 'az 指令'),
    help: L('Only ever run as `az account get-access-token`.', 'Solo se ejecuta como `az account get-access-token`.', 'Wird nur als `az account get-access-token` ausgeführt.', '只会以 `az account get-access-token` 方式运行。', '只會以 `az account get-access-token` 方式執行。'),
  }),
  azConfigDir: t.string({
    format: 'path',
    risk: 'path',
    advanced: true,
    placeholder: '~/.azure',
    label: L('az’s configuration folder', 'Carpeta de configuración de az', 'Konfigurationsordner von az', 'az 的配置文件夹', 'az 的設定資料夾'),
    help: L('AZURE_CONFIG_DIR, if az’s sign-in is not in the usual one.', 'AZURE_CONFIG_DIR, si la sesión de az no está en la habitual.', 'AZURE_CONFIG_DIR, falls die Anmeldung von az nicht im üblichen liegt.', 'AZURE_CONFIG_DIR，如果 az 的登录不在默认位置。', 'AZURE_CONFIG_DIR，如果 az 的登入不在預設位置。'),
  }),
});

export type StatusOptions = Infer<typeof statusOptions>;

/** The options as collect() takes them. */
export function collectOptions(o: StatusOptions): CollectOptions {
  const th: Thresholds = {
    errorsWarn: o.errorsWarn,
    errorsAlert: o.errorsAlert,
    restartsWarn: o.restartsWarn,
    restartsAlert: o.restartsAlert,
    redisWarn: o.redisWarn,
    redisAlert: o.redisAlert,
    maxSeverity: Math.max(0, SEVERITIES.indexOf(o.maxSeverity)),
    statelessMs: o.statelessMs,
    ignore: o.ignore,
  };
  return { ...th, environments: o.environments, probes: o.probes, azBin: o.azBin, azConfigDir: o.azConfigDir };
}

export const statusSource = defineSource({
  id: 'status',
  name: L('Azure status', 'Estado de Azure', 'Azure-Status', 'Azure 状态', 'Azure 狀態'),
  description: L(
    'Each Azure environment’s health, read only with the Azure CLI’s sign-in: container apps, gateways, Redis, Resource Health, Azure Monitor alerts and your URLs.',
    'La salud de cada entorno de Azure, solo lectura y con la sesión de Azure CLI: container apps, gateways, Redis, Resource Health, alertas de Azure Monitor y tus URL.',
    'Der Zustand jeder Azure-Umgebung, nur lesend mit der Anmeldung der Azure CLI: Container Apps, Gateways, Redis, Resource Health, Azure-Monitor-Alarme und deine URLs.',
    '各个 Azure 环境的健康状况，只读，使用 Azure CLI 的登录：容器应用、网关、Redis、资源运行状况、Azure Monitor 警报和你的网址。',
    '各個 Azure 環境的健康狀況，唯讀，使用 Azure CLI 的登入：容器應用程式、閘道、Redis、資源健康狀態、Azure Monitor 警報和你的網址。',
  ),
  options: statusOptions,
  intervalMs: 3 * 60_000,
  minIntervalMs: 60_000,
  timeoutMs: 2 * 60_000,
  read: (ctx) => collect(collectOptions(ctx.options), { now: ctx.now, signal: ctx.signal, ...(ctx.profile ? { profile: ctx.profile } : {}) }),
  choices: {
    subscriptions: (data: StatusData) => data.subscriptions.map((s) => ({ value: s.name, label: s.name })),
    labels: (data: StatusData) => data.envs.map((e) => ({ value: e.label, label: `${e.label} · ${e.name}` })),
  },
  demo: ({ now }): StatusData => demoStatus(now),
});
