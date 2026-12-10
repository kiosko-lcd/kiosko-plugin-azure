# kiosko-plugin-azure

Is everything all right in Azure? A traffic light per environment (production, pre-production…) that reads from across the room: **all good**, **attention**, **down**, **stopped**, or **signed out**; with the one to three things that are wrong under it, and the time of the last check. What it looks at: your container apps (running, their replicas, their revision's health, 5xx errors and restarts in the last 15 minutes), application gateways (backends down, failed requests), Redis caches (load and memory), virtual machines (running or not), what Azure's Resource Health reports unavailable, the Azure Monitor alerts that are firing, and, if you like, your own URLs. And an alert on every screen when production goes down, and another when it recovers.

**Read only**, with the Azure CLI's own sign-in (`az login`): no key, no secret to type, nothing it can change.

A plugin for [Kiosko](https://github.com/kiosko-lcd/kiosko), the widget mosaic for small USB LCD panels.

![The Azure template](docs/azure.png)

## Install

In Kiosko, **Plugins → Install from npm** → `kiosko-plugin-azure`, then restart Kiosko. Or from a terminal:

```sh
npm install --prefix ~/.config/kiosko/plugins kiosko-plugin-azure
```

(macOS: `~/Library/Application Support/Kiosko/plugins`, Windows: `%APPDATA%\Kiosko\plugins`.)

Then **New page → Azure** puts the three widgets together. It needs Kiosko 0.2.24 or later.

## Requirements

- **The [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli)**, signed in on the machine that runs Kiosko, as the user that runs it: `az login`. The plugin asks it for a token (`az account get-access-token`), which az renews by itself with its refresh token for as long as the sign-in lasts (usually 90 days of use). When it lapses, the widget says **Sign in with az login** in grey, not that Azure is down.
- **Read access** to the subscriptions: the **Reader** role is enough (Monitoring Reader too, for the alerts, if Reader is not on the whole subscription).
- Nothing else: by default it watches **every enabled subscription** `az account list` shows, each labelled from its name (`…-prod…` → PRO, important; `…-pre…`/staging → PRE; UAT, QA, TEST, DEV…).

## What it does on your machine

- **Runs `az`**, only as `az account get-access-token --resource https://management.azure.com/`: once when it starts and then about once an hour, a few minutes before the token expires (a second or two of CPU). Never `login`, `logout`, nor anything that changes Azure.
- **The token** stays in memory until it expires: never written to disk, never logged, never in an error message, never sent anywhere but `management.azure.com`. A `nextLink` pointing elsewhere is not followed with it.
- **Internet**: `management.azure.com` only (Azure Resource Manager), and the URLs you type, if any. **Only reads**: GETs, and Resource Graph queries (a POST that only reads). It never asks for an application gateway's backend health (that one is a POST that makes the gateway probe its backends).
- **Files**: none. What it knows lives in memory and is asked again after a restart.
- **Nothing runs when nothing shows it**: the status is read only while a widget of the plugin can come on an enabled screen. The alerts with no widget shown are off until you turn them on (below).

## How often, and what it costs Azure

Every check (every **3 minutes**, one for all the widgets):

- **Two Resource Graph queries** for all the subscriptions at once: the inventory (container apps with their running state and minimum replicas, gateways, caches, VMs' power state, failed provisionings) and the fired alerts.
- **Every 5 minutes**, the slow part: **Resource Health** per resource group, and **metrics** of the last 15 minutes: two requests per *running* container app (requests by status code; restarts and replicas) plus its revisions, one per gateway, one per cache. A stopped app is asked nothing.
- **Subscriptions**: once an hour.

With 6 container apps, a gateway and a cache per environment, that is about 30 requests every 5 minutes, far under Azure Resource Manager's limits (thousands an hour per principal). After a **429** (or a 503) it asks nothing until the time Azure gave, and shows the last picture with *Azure asked to wait* at the foot; after a network failure, the last picture with *No connection to Azure*.

## Widgets

### Azure status — `azure/status`

A lamp per environment, its state in a word, and under it the one to three things that are wrong, the worst first ("api: 212 5xx errors in 15 min", "App Gateway: 1 backend down", "Sev1 alert: pro-api-5xx", "Redis: memory at 92 %"), or how many apps are running when all is well. At the foot, when it last checked ("data from 12 min ago" when it couldn't check since). Fits a 290×250 tile, a wide bar, the ESP32's 172×320 and a Kindle in grey. **Urgent** when an important environment is down (it jumps ahead in its tile's rotation); **idle** when all is well. On a touch screen, **a tap on an environment** shows all of it, every finding and every app, for a minute; another tap goes back.

| | |
|---|---|
| **All good** (green) | Nothing wrong. |
| **Attention** (amber) | Something to look at: a restart, a few 5xx, a Sev2 alert, a cache at 80 %, a pre-production environment with a problem. |
| **Down** (red) | Something that stops the service in an important environment: many 5xx, an app failed or with no replicas, a gateway with no healthy backend, a Sev0–Sev1 alert, an app or VM unavailable. |
| **Stopped** (grey) | Every app of an environment stopped, with *Stopped apps and VMs: Normal*. |
| **Signed out** (grey) | `az` is not signed in, or not installed. |

![Status](docs/status.png) ![Small, in Spanish](docs/status-small.png) ![ESP32](docs/status-esp32.png)

![A wide bar](docs/status-bar.png)

![Production down](docs/status-down.png) ![Pre-production stopped for the night, in German](docs/status-asleep.png) ![Signed out](docs/status-signed-out.png)

![Tapped: pre-production in detail](docs/status-detail.png) ![On a Kindle](docs/status-kindle.png)

**Environments** (which to show, by label or name), **Show the time of the check**.

### Container apps — `azure/apps`

Every container app, the troubled first: a dot of its state, its environment, its name (shortened: the part all of them share is cut), and at the right its replicas against its minimum, its 5xx errors and restarts in the last 15 minutes. **Detailed** adds its revision's health and requests. **Only problems** shows only those with something wrong, and passes its turn when there are none.

![Container apps](docs/apps.png) ![Small](docs/apps-small.png)

### Azure alerts — `azure/alerts`

The Azure Monitor alerts firing now, the most severe first: severity, environment, rule, what it is about and for how long. Passes its turn when none fire.

![Azure alerts](docs/alerts.png) ![Small, in Chinese](docs/alerts-small.png)

## Alerts

From **Azure alerts** (`azure/watch`), a source of its own made from the status, asking Azure nothing:

- **PRO is down** (critical), with the first two things wrong: when an important environment stays red for **two checks in a row** (six minutes at the usual pace), so that a blip doesn't flash every panel.
- **PRO recovered** (info), when it has been well for as many checks, with how long it lasted. It goes away after 15 minutes.
- **Azure: signed out** (warning), when `az`'s sign-in lapses, since nothing can be watched until `az login`.
- Optionally **amber too**, and **every environment** rather than only important ones.

Checks that couldn't reach Azure (no network, a 429) count neither way: the alert stays raised while it can't see, and doesn't raise on a failure of its own.

**The alerts are off until you turn them on**: in **Settings → Data sources → Azure alerts**, turn on **Watch for alerts without a widget**. Then the status is read even with no widget shown.

## Options

In **Settings → Data sources → Azure status**:

| Option | |
|---|---|
| Environments | Empty: every enabled subscription. Or a list: subscription (name or id, picked from those az shows), label (PRO, PRE…), importance (automatic, important, normal) and **Stopped apps and VMs** (*Attention*, *Normal* for an environment stopped on purpose at night, or *Down*). |
| Leave out | Resources, resource types or alert rules not to watch: `my-test-vm`, `microsoft.compute/virtualmachines`, `*-cpu-alert`. |
| 5xx errors: amber / red from | 5 / 50 in 15 minutes, per app. |
| Restarts: amber / red from | 1 / 5 in 15 minutes, per app. |
| Redis: amber / red from | 80 % / 95 % of load or memory. |
| Azure Monitor alerts up to | Sev3. Sev0–Sev1 turn it red, Sev2 amber; Sev3–Sev4 are only listed. |
| Alerts that don't resolve count for | 1 hour. Log and activity-log alerts (Resource Health's, a policy's) stay *fired* until someone closes them; after this they are not counted. 0: until then. |
| Your URLs | URL, name, environment, expected status (200), slow after (3 s). One GET each per check, without following redirects. |
| az command, az's configuration folder | Advanced: another `az`, or `AZURE_CONFIG_DIR` if its sign-in is not in `~/.azure`. |

A non-important environment is amber at most. A subscription you name that can't be found says so in its cell.

## Tested against

- **A real Azure tenant**, read only, on 10 December 2026 around 04:20 UTC: two subscriptions (production, and pre-production stopped for the night), each with six container apps in an environment, an application gateway, a Redis cache, a key vault, a registry; and a stopped VM. Its answers, with every name, GUID and address made up (`scripts/capture.ts`, Contoso), are in `src/fixtures`; the tests read them: the inventory, the alerts, Resource Health's pages, the revisions, the metrics of an app, a gateway and a cache.
- What that found, and what the plugin does about it:
  - **Resource Health** is slow per subscription (twenty almost empty pages, about a minute) and quick per resource group (two pages, three seconds): it is asked per resource group. It doesn't cover container apps (they are judged by their own state and metrics). Its Resource Graph table had a single row, so it isn't used.
  - **Metrics**: Requests and RestartCount can't go in the same request when split by status code: two per app. RestartCount is cumulative per replica: restarts are its growth in the window.
  - **Stateless alerts**: an Azure Policy rule had about a hundred Resource Health alerts *fired* for a month (Sev4). Hence the window for alerts that don't resolve, and Sev3 as the default.
  - **A stopped environment**: its gateway has no healthy backend and a Sev1 alert says so; with *Stopped: Normal* it shows Stopped in grey, and none of that counts.
- **A Kiosko 0.2.29 sandbox** with that tenant, live: see *End to end*.

### End to end

`scripts/e2e-sandbox.sh`: the plugin linked into a Kiosko sandbox, a virtual 1280×480 screen with the Azure page, the alerts' source on, pre-production with *Stopped: Normal*, for eight minutes.

On 10 December 2026 at 05:30 (CET), with the tenant above:

- **Production all good**: six of six apps running, each with its replicas at its minimum (1/1, 2/2), no 5xx, no restarts, its gateway's backends healthy.
- **Pre-production Stopped**, in grey: its six apps stopped for the night; the Sev1 alert of its gateway (no healthy backend, since the apps behind it are stopped) listed in the alerts widget, and its stopped VM, neither of them turning it amber; the hundred stateless Sev4 alerts left out.
- **No alert raised**, as it should be: production stayed green, and pre-production is neither important nor up.
- The first read came a minute after starting (Kiosko retries a source a minute after its plugin's process is still starting), then every three minutes.
- **CPU**: 0.86 % of one core for the whole Kiosko (painting and encoding the 1280×480 page, and the plugin's own process) over eight minutes. **Memory**: the plugin's isolated process about 170–190 MB resident (a Node process of its own: most of it is Node's); Kiosko's own measure of the plugin, with its sample data, 26 MB settled for its three widgets.

Not tried live: production down (the tests and the sample data cover it), a 429 from Azure, a sign-in that lapses while running (the tests cover both), and the URLs probes against real sites.

## Credits and licences

Azure, Azure Resource Manager, Resource Graph, Resource Health, Azure Monitor and Container Apps are Microsoft's; this plugin uses their public REST APIs and is not made or endorsed by Microsoft. See NOTICE.

## Development

```sh
npm test                                          # the tests, on the recorded answers
npm run check                                     # types
node --conditions=source scripts/screenshots.ts   # docs/*.png from the sample data (made-up environments)
node --conditions=source scripts/capture.ts <names.json>   # record Azure's answers again, names made up (see the script)
scripts/e2e-sandbox.sh <kiosko checkout> <port> [minutes]  # live, in a Kiosko sandbox, with your az sign-in
```

## License

MIT (see LICENSE and NOTICE).
