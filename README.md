# Holocron

Dashboard for my home server: server values, running services and links to them.

## Run

On the server, in this folder:

    docker compose up -d --build

Then open http://192.168.1.100:3200 (LAN) or http://100.100.53.111:3200 (Tailscale).

Update: `git pull`, then the same command again.

## Structure

| Path | Purpose |
|---|---|
| `src/server.js` | Web server: serves the page, `/api/status` and `/api/devices` |
| `src/host.js` | Reads CPU, memory, temperature, uptime, disks and RAID |
| `src/containers.js` | Lists the containers and works out their CPU and memory use |
| `src/config.js` | Applies `config/services.json` |
| `src/history.js` | Records one value per minute, keeps 30 days in `data/history.db` (SQLite) |
| `src/collector.js` | Third container: counts wiki pages and looks at the backups, see below |
| `src/problems.js` | Finds problems and explains them: reason, what to do, command |
| `src/alerts.js`, `src/telegram.js` | Log of problems and messages to Telegram, see below |
| `src/settings.js` | Which messages are sent |
| `src/backrest.js` | Receives the results of Backrest |
| `src/power.js`, `server/` | Switching the server off, see below |
| `src/backups.js` | Decides whether the backups are recent enough |
| `src/ollama.js` | Asks Ollama for installed and loaded models |
| `src/devices.js`, `src/themes.js`, `src/store.js` | Devices and themes added on the page |
| `src/docker-proxy.js` | Second, tiny container: the only one with access to Docker, see below |
| `public/` | The page. All visible texts are in `texts.js`, all colours at the top of `style.css` |
| `config/services.json` | Names, icons and order of the services, see below |
| `test/` | Tests, run with `npm test` (Node 22 or newer, no packages needed) |

## config/services.json

Edit, commit, push, then `git pull` on the server. No restart needed. A mistake in the file is shown on the page.

`services` changes how a container is shown. The key is the container name (`docker ps`), every field is optional, and
the order in the file is the order on the page. Containers that are not in the file follow after them.

| Field | Meaning |
|---|---|
| `name`, `icon`, `description` | What the card shows. `icon` is an emoji; without one the first letter is used |
| `hide` | `true` hides the container |
| `link` | `false` for services without a web page: no Open button, but it is still checked |
| `port` | Which port to open, if there are several (default: the lowest) |
| `path` | Page to open, for example `admin` |
| `url` | Full address instead of port and path |
| `stats` | Extra numbers: `grimoire` (pages, files, last edit) or `ollama` (models) |

`backups` sets the name, icon and allowed age (`maxAgeDays`) for `wiki` and `restic`. A single restic repository can have
its own entry, for example `"restic/vampy": { "name": "Laptop", "maxAgeDays": 3 }`.

## Other devices

Added, edited and deleted on the page itself. They are stored on the server in `data/devices.json`, which is not part of
the repo. Everyone who can open the page can change them, because there is no login.

## Copy

The small button on a service and the one next to "Server" copy the values as plain text, one per line.

## Messages to Telegram

Holocron checks every minute and writes to a Telegram bot when

- a RAID array lost a disk, is inactive, missing or being rebuilt: at once
- a service has crashed, keeps restarting or reports a problem: after 5 minutes. Stopped on purpose does not count
- a backup is too old, empty or missing

A problem that stays is repeated once a day, and there is a message when it is over. The messages contain no addresses,
host names or user names. If the server or its internet connection is down, nothing can be sent.

Set up: create a bot with @BotFather and put its token into `.env` in this folder (`chmod 600 .env`):

    TELEGRAM_BOT_TOKEN=...
    TELEGRAM_CHAT_ID=...

`docker compose up -d`, write anything to the bot, then `docker compose exec holocron node src/telegram-id.js` shows the
chat ID. After adding it, run `docker compose up -d` once more and use "Send test message" in the menu.

"Choose messages" in the menu switches every kind, every service and every backup on or off, and sets how long a service
may be down first. This is stored in `data/settings.json`. Until something is saved there, `alerts` in
`config/services.json` applies. What cannot be sent is sent later.

## Reports

Every problem is listed on the page with its reason, what to do and a command for the server, also when its message is
switched off. Open problems are at the top of the page, the last 100 are kept in `data/alerts.json`.

Why a service stopped comes from Docker. `docker-proxy.js` passes on only exit code, lack of memory, Docker's own error,
number of restarts and the last health check. Logs stay closed, because they can contain passwords and the page is open.

Why a restic backup failed is known only to Backrest. It can report to Holocron, which answers like a Gotify server:

1. Put `REPORT_TOKEN=` with at least 16 characters into `.env` and run `docker compose up -d`.
2. In Backrest, edit the repository and add a Gotify hook. Base URL: the address of Holocron, token: the same token, title:
   a name for the device, text: unchanged. Conditions: `SNAPSHOT_SUCCESS`, `SNAPSHOT_WARNING`, `SNAPSHOT_ERROR`,
   `CHECK_SUCCESS`, `CHECK_ERROR`.

The error text is shown only on the page, Telegram gets a general reason. Logins in addresses are removed. If the server
itself cannot be reached, no report arrives either, and the backup is reported as too old later.

## Power off and SSH

"Copy SSH command" copies `ssh USER@ADDRESS` with the address of the open page. The user is `sshUser` in
`config/services.json`; without it there is no button.

"Power off" asks for a PIN, only here, the rest of the page has no login. After 5 wrong PINs it is locked for 15 minutes
for everyone. Holocron has no right to switch anything off: it creates `data/poweroff.request`, and a systemd service on
the server deletes that file, sets the clock for the next start (Monday to Friday, 07:45) and switches off. If the clock
cannot be set, the server stays on. Install it once, in this folder:

    sudo install -m 755 server/holocron-poweroff /usr/local/sbin/
    sudo install -m 644 server/holocron-poweroff.path server/holocron-poweroff.service /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now holocron-poweroff.path

Add `POWEROFF_PIN=` with at least 6 digits to `.env` and run `docker compose up -d`. The script on the server is a copy
on purpose, so changing a file in this folder never changes what root runs. Paths and times are at its top; the path is
also in `holocron-poweroff.path`.

## Themes

Dark and light, chosen in the menu at the top right and remembered per device. Without a choice the page follows the
device. Font: Chakra Petch (SIL Open Font License).

Own themes are JSON files, uploaded in the same menu and stored in `data/themes.json`. "Download template" gives a file
with all colours and texts of the current theme. `themes/crimson.json` is an example. Format:

- `name` (the same name replaces the old theme), `version`, `base` (`dark` or `light`)
- `background`: `stars`, `panels` or `plain`
- `colors`: `#rrggbb`. What is missing comes from the base
- `texts`: what is missing stays as it is. Keep the placeholders in `{ }`

## History

Every minute, also when nobody has the page open. One point in the chart is 1 minute (1 hour), 5 minutes (24 hours),
30 minutes (7 days) or 2 hours (30 days). Values are written every 5 minutes and when Holocron stops.

## Rules

- Holocron only reads and displays. It can only write to its own `data` folder.
  Even the power off is just a request in that folder.
- Access to the Docker socket means full control of the server. So the dashboard itself never gets it: `docker-proxy.js`
  has it and answers exactly two read-only questions (list of containers, usage of one container). Passwords from `.env`
  files, logs and all commands stay out of reach. It has no port to the outside.
- "Not answering" means: the container runs, but its port did not react twice in a row. The browser asks, about every
  30 seconds, so it shows what the device in your hand can really reach.
- The collector can read the wiki and the backup folders, so it has no network at all and passes on only numbers and
  dates. It runs every 10 minutes. A backup counts by the date of its file, the content is not checked.
- Bifrost has no numbers here: it only gives them out with the admin password.
- CPU per service is the share of the whole server (100% = all cores busy), so it compares with the CPU card.
- New containers show up by themselves. The label `holocron.hide: "true"` or the config file hides one.
- No login, so it is only bound to the LAN and Tailscale addresses.
- The page asks for new values every 3 seconds, and only while it is visible.
- A value that cannot be read shows "Not available"; the rest keeps working.

## Plan

- [x] Part 1: server values
- [x] Part 2: containers with status, uptime, CPU and memory
- [x] Part 3: links, reachability check, own names/icons/hidden services by file, links to other devices
- [x] Devices on the page, Open buttons, menu with dark and light theme
- [x] History, numbers from the services, backup status, own themes
- [x] Messages to Telegram
- [x] Power off with PIN, SSH command
- [x] Reports with reasons, choice of messages, results of Backrest
