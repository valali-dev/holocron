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
| `src/devices.js` | Stores the devices added on the page |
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

## Other devices

Added, edited and deleted on the page itself. They are stored on the server in `data/devices.json`, which is not part of
the repo. Everyone who can open the page can change them, because there is no login.

## Copy

The small button on a service and the one next to "Server" copy the values as plain text, one per line.

## Themes

Dark and light, chosen in the menu at the top right and remembered per device. Without a choice the page follows the
device. All colours are variables at the top of `style.css`. Font: Chakra Petch (SIL Open Font License).

## Rules

- Holocron only reads and displays. The only thing it can write is its own list of devices.
- Access to the Docker socket means full control of the server. So the dashboard itself never gets it: `docker-proxy.js`
  has it and answers exactly two read-only questions (list of containers, usage of one container). Passwords from `.env`
  files, logs and all commands stay out of reach. It has no port to the outside.
- "Not answering" means: the container runs, but its port did not react twice in a row. The browser asks, about every
  30 seconds, so it shows what the device in your hand can really reach.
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
- Later: own themes, history, values from the services themselves
