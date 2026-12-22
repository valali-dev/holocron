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
| `src/server.js` | Web server: serves the page and `/api/host` |
| `src/host.js` | Reads CPU, memory, temperature, uptime, disks and RAID |
| `public/` | The page. All visible texts are in `texts.js`, all colours at the top of `style.css` |
| `test/` | Tests, run with `npm test` (Node 22 or newer, no packages needed) |

## Rules

- Holocron only reads and displays. It cannot change anything on the server.
- No login, so it is only bound to the LAN and Tailscale addresses.
- The page asks for new values every 3 seconds, and only while it is visible.
- A value that cannot be read shows "Not available"; the rest keeps working.

## Plan

- [x] Part 1: server values
- [ ] Part 2: containers with status, uptime, CPU and memory (read-only socket proxy)
- [ ] Part 3: links, reachability check, own names/icons/hidden services by file, links to other devices
- Later: themes, history, values from the services themselves
