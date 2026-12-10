/**
 * Is everything all right in Azure? A traffic light per environment that
 * says so from across the room, with the one to three things that are
 * wrong; the container apps of each, and the Azure Monitor alerts firing;
 * and an alert on every screen when production goes down, and when it
 * recovers. Read only, with the Azure CLI's sign-in.
 */
import { definePlugin } from '@kiosko/sdk';
import { alerts } from './alerts-widget.ts';
import { apps } from './apps-widget.ts';
import { ARM_HOST } from './arm.ts';
import { L, LANGUAGES } from './i18n.ts';
import { statusSource } from './source.ts';
import { status } from './status-widget.ts';
import { VERSION } from './version.ts';
import { watchSource } from './watch.ts';

export { alerts } from './alerts-widget.ts';
export { apps } from './apps-widget.ts';
export { status } from './status-widget.ts';
export { STATUS, statusSource } from './source.ts';
export { WATCH, watchSource } from './watch.ts';

export default definePlugin({
  id: 'azure',
  name: L('Azure', 'Azure', 'Azure', 'Azure', 'Azure'),
  version: VERSION,
  description: L(
    'Is everything all right in Azure? A traffic light per environment (production, pre-production…) that reads from across the room, with the one to three things that are wrong: a container app with 5xx errors or restarts, an unhealthy revision, missing replicas, an application gateway with backends down, a Redis cache near its limit, a resource Resource Health reports unavailable, Azure Monitor alerts firing and your own URLs. Read only, with the Azure CLI’s sign-in (az login), no key to type. And an alert on every screen when production goes down, and when it recovers.',
    '¿Está todo bien en Azure? Un semáforo por entorno (producción, preproducción…) que se lee desde lejos, con las una a tres cosas que fallan: una container app con errores 5xx o reinicios, una revisión que no está sana, réplicas que faltan, un application gateway con backends caídos, una caché Redis al límite, un recurso que Resource Health da por no disponible, alertas de Azure Monitor disparadas y tus propias URL. Solo lectura, con la sesión de Azure CLI (az login), sin claves que escribir. Y un aviso en todas las pantallas cuando producción cae, y cuando se recupera.',
    'Ist in Azure alles in Ordnung? Eine Ampel pro Umgebung (Produktion, Vorproduktion …), die man von Weitem liest, mit den ein bis drei Dingen, die nicht stimmen: eine Container App mit 5xx-Fehlern oder Neustarts, eine ungesunde Revision, fehlende Replikate, ein Application Gateway mit ausgefallenen Backends, ein Redis-Cache am Limit, eine Ressource, die Resource Health als nicht verfügbar meldet, ausgelöste Azure-Monitor-Alarme und deine eigenen URLs. Nur lesend, mit der Anmeldung der Azure CLI (az login), ohne Schlüssel. Und ein Hinweis auf jedem Bildschirm, wenn die Produktion ausfällt und wenn sie sich erholt.',
    'Azure 一切正常吗？每个环境（生产、预生产…）一个远处也能看清的指示灯，并列出出问题的一到三件事：容器应用出现 5xx 错误或重启、修订版不正常、副本不足、应用程序网关后端异常、Redis 缓存接近上限、资源运行状况报告不可用的资源、已触发的 Azure Monitor 警报，以及你自己的网址。只读，使用 Azure CLI 的登录（az login），无需输入密钥。生产环境故障和恢复时，会在所有屏幕上提醒。',
    'Azure 一切正常嗎？每個環境（正式、預備…）一個遠處也能看清的指示燈，並列出出問題的一到三件事：容器應用程式出現 5xx 錯誤或重啟、修訂版不正常、副本不足、應用程式閘道後端異常、Redis 快取接近上限、資源健康狀態回報無法使用的資源、已觸發的 Azure Monitor 警報，以及你自己的網址。唯讀，使用 Azure CLI 的登入（az login），無需輸入金鑰。正式環境故障和恢復時，會在所有螢幕上提醒。',
  ),
  author: 'Loksly',
  license: 'MIT',
  homepage: 'https://github.com/kiosko-lcd/kiosko-plugin-azure#readme',
  repository: 'https://github.com/kiosko-lcd/kiosko-plugin-azure',
  icon: 'cloud',
  sdk: '^0.2.24',
  platforms: ['linux', 'darwin', 'win32'],
  languages: LANGUAGES,
  // The alerts' source is made from the status'; a tap shows an environment in detail (Kiosko 0.2.24 and later).
  requires: ['source-deps'],
  // Azure Resource Manager only (read); the Azure CLI, only for its token; and the URLs the user types, if any.
  permissions: { network: [ARM_HOST, 'user'], exec: ['az'] },
  resources: {
    memoryMb: 20,
    cpu: 'low',
    note: L(
      'The Azure CLI runs about once an hour, for a new token (a second or two of CPU); everything else is a few requests every few minutes.',
      'Azure CLI se ejecuta más o menos una vez por hora, para un token nuevo (uno o dos segundos de CPU); lo demás son unas pocas peticiones cada pocos minutos.',
      'Die Azure CLI läuft etwa einmal pro Stunde für ein neues Token (ein bis zwei Sekunden CPU); alles andere sind ein paar Anfragen alle paar Minuten.',
      'Azure CLI 大约每小时运行一次以获取新令牌（占用一两秒 CPU）；其余只是每隔几分钟发出少量请求。',
      'Azure CLI 大約每小時執行一次以取得新權杖（佔用一兩秒 CPU）；其餘只是每隔幾分鐘發出少量請求。',
    ),
  },
  widgets: [status, apps, alerts],
  sources: [statusSource, watchSource],
  templates: [
    {
      id: 'azure',
      name: L('Azure', 'Azure', 'Azure', 'Azure', 'Azure'),
      icon: 'cloud',
      wide: [
        { x: 0, y: 0, w: 0.42, h: 1, widgets: ['status'] },
        { x: 0.42, y: 0, w: 0.58, h: 0.62, widgets: ['apps'] },
        { x: 0.42, y: 0.62, w: 0.58, h: 0.38, widgets: ['alerts'] },
      ],
      square: [
        { x: 0, y: 0, w: 1, h: 0.45, widgets: ['status'] },
        { x: 0, y: 0.45, w: 1, h: 0.35, widgets: ['apps'] },
        { x: 0, y: 0.8, w: 1, h: 0.2, widgets: ['alerts'] },
      ],
      tall: [
        { x: 0, y: 0, w: 1, h: 0.42, widgets: ['status'] },
        { x: 0, y: 0.42, w: 1, h: 0.38, widgets: ['apps'] },
        { x: 0, y: 0.8, w: 1, h: 0.2, widgets: ['alerts'] },
      ],
    },
  ],
});
