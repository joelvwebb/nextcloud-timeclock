# Desktop ↔ Nextcloud sync

The desktop app works fully offline against a local JSON database and synchronises with the Time Clock app on your
Nextcloud server whenever it can.

## Set-up

1. In Nextcloud create an **app password** for a Nextcloud **administrator**
   (*Settings → Security → Devices & sessions*). The sync API is admin-only.
2. Desktop app → **Nextcloud sync**: enter the server address (`https://cloud.example.org`), the user name and the
   app password. The connection is refused unless the address is `https` (plain `http` is only allowed for
   `localhost`).
3. Press **Test connection**, then **Sync now**. Optionally enable automatic sync.

The password is stored with the operating system keyring (Electron `safeStorage`). If the OS offers none, it is stored
base64-encoded in the data file and the app tells you so.

## How it works

* The first sync **merges** everything on the desktop into the server (matching by natural keys such as employee name or
  punch time, so nothing is duplicated), then downloads a full snapshot. From then on the server is authoritative.
* Every local change (punch, edit, request, tip, leave rule…) is queued in an outbox with a client id (`cid`) and sent as
  an idempotent operation (`insert`, `update`, `delete`, `decide`, `settings`). Negative local ids are mapped to server
  ids as soon as the server answers. A retry never creates duplicates.
* Operations the server rejects (for example editing a locked pay period) stay in a *failed* list for review.
* Conflicts: **last writer wins** at record level.
* While connected, *Restore (replace)* is disabled so that a restore cannot silently wipe the server.

## Endpoints (Nextcloud side)

| Method | URL | Purpose |
|---|---|---|
| GET | `/apps/timeclock/api/ping` | Version/credentials check |
| GET | `/apps/timeclock/api/sync/pull` | Full snapshot of every table and the settings |
| POST | `/apps/timeclock/api/sync/push` | Batch of operations `[{e, op, cid, id?, d?}]` |
| POST | `/apps/timeclock/api/import` | Merge/replace import used for the first upload |

All calls use HTTP basic auth (app password) and the header `OCS-APIRequest: true`.

## Not synchronised

Email alerts are sent only by the server. The desktop admin password is local to each computer.
