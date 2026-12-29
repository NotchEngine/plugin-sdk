# Plugin author guide

## Create a plugin

With Node.js 24.2 or later, run `npx github:NotchEngine/plugin-sdk my-plugin`. It creates the template and installs dependencies. Inside the project, run `npm test` and `npm run dev`. Pass `--skip-install` if you prefer to install dependencies yourself.

## Runtime

Write a named `render` export in `main.ts`. Use standard ES modules and type-only SDK imports.

```ts
import type { Render } from "@notchengine/plugin-sdk"
import { activityRow } from "./activity"

export const render: Render<"power"> = ({ sources }) => ({
  rows: sources.map(activityRow),
  empty: "No sources available"
})
```

Use `npm run check` for strict TypeScript checks, `npm test` for fixtures, and `npm run dev` to rerun on changes. TypeScript checks the module graph with ES2022 libraries. esbuild bundles static imports into a single synchronous script. Keep dependencies small, deterministic and compatible with a host without browser or Node globals. The local Node preview is for trusted author code only.

The app starts a fresh QuickJS-NG heap per call. It supplies no DOM, Node, filesystem, network, timer or native callback APIs. The heap budget is 8 MiB, the stack is 256 KiB and the execution budget is 10 ms. Keep source under 128 KiB, input and output under 64 KiB each, and the signed file under 256 KiB.

See [the types](../src/api.ts) and [official examples](https://github.com/NotchEngine/plugins). A page can contain up to three uniquely identified rows with at most two meters each. Row IDs and actions use up to 64 lowercase ASCII letters, digits, periods or hyphens, beginning with a letter or digit. Use plain text. UTF-8 byte limits are 64 for titles, 128 for details, notes and empty states, and 32 for meter labels. Meter values range from zero through one. Reset times use Unix seconds.

Set a row's `indicator` to `active`, `waiting`, `idle` or `off`. Use `waiting` when someone needs to respond. The host draws a steady orange dot. Include the reason in the localized `detail` so the status is clear without color.

Selecting a row with an action puts its action ID in the next snapshot's `selection`. Selecting the same action clears it. Selection is local to the current visit. Actions never invoke system commands.

## Settings

Add an optional `settings` array to `manifest.json`. Each group defines a section in the installed plugin’s **Settings** sheet. Groups and controls appear in declaration order. The signed manifest defines the controls. No UI code runs inside the plugin.

```json
{
  "permissions": { "files": ["@data/metrics.json"] },
  "settings": [
    {
      "id": "display",
      "title": "Display",
      "controls": [
        { "type": "toggle", "label": "Show usage", "bind": "show-usage", "defaultValue": true },
        { "type": "text", "label": "Caption", "bind": "caption", "defaultValue": "" },
        { "type": "select", "label": "Layout", "bind": "layout", "defaultValue": "full",
          "options": [{"id":"full","label":"Full"},{"id":"compact","label":"Compact"}] }
      ]
    },
    {
      "id": "data",
      "title": "Data",
      "description": "Select the folder containing metrics.json.",
      "controls": [
        { "type": "directory", "label": "Data folder", "bind": "sources.data.directory" }
      ]
    }
  ]
}
```

Read scalar values in `render`, for example `const showUsage = input.settings?.["show-usage"] !== false`. Preview merges fixture `input.settings` with defaults. Settings are per installation. Keep binding names stable across releases. Text accepts up to 256 UTF-8 bytes and is visible to the plugin. Never request credentials.

The host reserves `sources.<id>.directory` and `sources.<id>.executable` for local resources. A directory requires a matching file permission. For example, declaring `@data/metrics.json` allows reading that single file in the folder the user picks. The host returns no data until a folder is selected. An executable requires that tool’s activity or service declaration. Only a user can select a path. Path controls accept no defaults. Paths never appear in snapshots. Only an approved official service can launch its fixed usage operation. Setting a path grants no access.

Use up to 16 groups and 32 bindings in total, including the list binding. Group IDs and bindings follow the row ID rules and must each be unique. Group titles, descriptions and control labels allow 64, 192 and 96 UTF-8 bytes respectively. A select control has 2–12 unique options. Use option IDs for the default and stored values.

### Selectable groups

Declare a `sourceList` to let users add and remove named groups. The host builds the menu from groups with a unique `source` matching a declared input. Groups without a `source` stay visible. This example offers a folder that supplies a report.

```json
{
  "permissions": { "files": ["@data/report.json"] },
  "sourceList": {
    "bind": "reports", "title": "Reports", "addLabel": "Add report",
    "emptyLabel": "Add a report to get started.", "maxItems": 3
  },
  "settings": [{
    "id": "local", "source": "data", "title": "Local report",
    "controls": [
      { "type": "directory", "bind": "sources.data.directory", "label": "Report folder" },
      { "type": "toggle", "bind": "totals", "label": "Show totals", "defaultValue": true }
    ]
  }]
}
```

Read the ordered IDs in `input.settings?.reports`. An explicit `[]` stays empty after restart. Until the first edit, the app selects approved items in declaration order, up to `maxItems` (1–12). For one row per item, cap the list at three. Preview assumes all items are approved. Override the list in fixture settings to test other selections.

Removing an item stops its reads and hides its scalar values from the script. Local settings and grants are retained for reuse. Adding an item cannot grant access. The user reviews permissions separately.

## Permissions

Use API version 1. A signed manifest declares an allowlist. The host validates it and users can narrow it at installation and later. Community permissions start off. Adding an item requires review. Use `"permissions": {}` for a static page.

```json
{
  "permissions": {
    "files": ["@data/metrics.json", "~/Documents/metrics.json"],
    "network": ["https://example.org/status.json"],
    "system": ["power"]
  }
}
```

- `activity` selects a registered source by ID. It covers whether the tool is running and the plan's `activityOnly` inputs: the tool's own record of its tasks. Those need no `files` entry. Private titles stay in the native view.
- `files` accepts exact JSON files under `~/Documents/` or `~/Library/Application Support/NotchEngine/Inputs/`. Use simple ASCII filenames without hidden components or links.
- `network` accepts fixed HTTPS GET URLs with full public domain names. No wildcard, IP literal, credentials, port, query, fragment or redirect is allowed.
- `system` supports `power`. The host reports external power and optional battery charge.
- `accounts` lets the host ask a tool's provider for usage with the tool's saved sign-in. It requires a registered, bundled plan and a verified official publisher. The sign-in goes only to the one address in the plan and never reaches a script.
- `services` requires a registered, bundled command plan and a verified official publisher. Scripts cannot submit commands or arguments.

General JSON documents appear as optional text in `snapshot.resources?.[pathOrURL]`. Parse with `JSON.parse` and validate the data. Each document is limited to 8 KiB. A page can request up to four documents and 24 items total. Local files refresh every ten seconds and remote documents every minute while visible.

## Live Activities and row actions

A page can also say something while the island is closed. Return an `activity` for a state that lasts, such as a task waiting for the user, and a `notice` for something that just happened. Each has an `id`, an optional `indicator`, and a short `leading` and `trailing` text for the two sides of the notch.

```ts
return {
  rows,
  activity: waiting ? {id: "waiting", indicator: "waiting", leading: "Codex", trailing: "Waiting"} : undefined,
  notice: finished ? {id: "done", indicator: "done", leading: "Codex", trailing: "Done", duration: 10} : undefined
}
```

The activity stays for as long as renders return it. A notice shows once, over the activity, for its `duration` of 2 to 60 seconds. When the pointer reaches either, the island opens on the plugin's page.

To get them, declare `"liveActivity": {"bind": "live-activity"}` in the manifest and a toggle with that binding in `settings`. While the toggle is on, the host goes on following the plugin's tools when the island closes: it then reads only what the `activity` permission covers, and only when a tool's folder changes, one of its processes quits, or the tool itself says that its state changed. A render for the Live Activity receives `previous`, the sources of the Live Activity render before, so a plugin can tell that a task has ended. While the page shows, these renders go on with everything the page reads, and a notice is dropped, because the page shows what it tells of. A render for the page itself has no `previous`, and its activity and notice are ignored.

A Live Activity is for what the user isn't looking at. While the toggle is on, the host sets `front` to `"1"` on each row whose task shows in front: its tool runs in the app in front or, in Terminal and iTerm2 once the user lets NotchEngine control them, in the tab in front. Count such tasks apart in the transform, leave them out of the activity, and give no notice when the one that ended was among them. The host takes a new sample when the user brings another app or tab in front, so an activity appears once its task is no longer showing.

A setting can depend on a permission: `"requires": "activity"` makes the control unavailable, with a note, until a permission of that kind is granted.

Set `activate` on a row to its own source ID to make the row clickable: the host brings forward the app that runs the tool. In Terminal and iTerm2 it selects the tab, for which macOS asks the user once. A row has either `activate` or `action`.

## Input plans and localization

An optional `translations.json` maps language tags to dictionaries of display strings. The SDK signs the dictionaries in the manifest. Use `{count}` for a numeric substitution.

Official integrations can use an [input catalog](../src/api.ts). Declare `sourceList` in the manifest and provide `inputs.json` with a shared array of path `controls` and an ordered `plans` array. Each plan describes process matches, projected file fields and any fixed local service operation. The SDK generates a settings group and permission targets for each plan. The plan's optional `description` appears in the settings group.

Export a pure `render` from `inputs/<id>.ts` for each plan. The SDK discovers these modules by ID and tests them with `transform-fixtures.json`. Add a plan and its module to extend the menu. See the [example catalog](https://github.com/NotchEngine/plugins/blob/main/agents/inputs.json). The app registers privileged operations only from signed official packages shipped with it. Adding an operation requires a reviewed bundled plan.

Only approved projections reach the isolated transform. Projected fields are strings. A line stream can also include a bounded history. Private text stays in the app, which resolves the opaque title reference for the matching row. Page code receives the transform's output via `sources`. It may set `loadingMeters` on any row while data is pending.

### Tasks that are a process

Agents start each other, and a tool started for one task often runs outside its own task list. Name what starts the tool that way in the plan's `taskArguments`: a subcommand, such as `["exec"]`, or an option, such as `["-p", "--print"]`. Each such process then comes as a row of the sample's `tasks` for as long as it lives, with a private `title` that the host resolves to the name of the folder it works in.

A word that begins with a hyphen is compared with every option of the process, up to an `=`. Another word is compared with its subcommand: the first argument that no option could own, so a word right after an option without `=` is taken for that option's value. The host keeps no argument, and a process that has quit but is still listed does not count. Leave the field out when the tool lists such runs itself, or a run would count twice.

### Array counts and log history

Use `counts` to map output names to array paths. For example, `"counts": {"size": "items"}` exposes the array length as a decimal string. An empty array gives `"0"`. A missing or non-array value omits the field. Array elements stay private.

One column in a `lines` file can request a `history`. Each match on that column starts a new interval. Within the interval, the first matching history selector projects each complete line. The host sends the latest 1–32 selected entries in chronological order, subject to its input budget, and omits an empty history.

```json
{
  "match": {"kind": ["batch"]},
  "fields": {"batch": "number"},
  "history": {
    "limit": 16,
    "reference": "itemId",
    "columns": [
      {"match": {"kind": ["add", "remove"]}, "fields": {"action": "kind"}}
    ]
  }
}
```

With the optional `reference` path, equal scalar keys receive the same opaque `reference` within one history. References can change across snapshots. The original keys stay in the host. History selectors can project scalar fields and counts. They cannot expand lists, request titles or nest histories.

### Control sockets

A `socket` file asks a tool that is already running, over a Unix socket in its own folder. The host speaks fixed WebSocket text frames: `open`, said once when a connection opens, and `messages`, the question, sent in order for each reading. It projects the first reply that a column's `match` accepts. Every column needs a `match`. The file must be `activityOnly`, and its path may contain folders. The host follows a link only to a socket that the user owns, waits half a second at most, and starts no process.

```json
{
  "id": "threads",
  "path": "control/tool.sock",
  "format": "socket",
  "activityOnly": true,
  "open": ["{\"id\":0,\"method\":\"hello\"}"],
  "messages": ["{\"id\":1,\"method\":\"list\"}"],
  "changes": {"method": ["status/changed", "closed"]},
  "columns": [
    {"match": {"id": ["1"]}, "each": "result.items", "fields": {"state": "status"}, "title": "name"}
  ]
}
```

The connection stays open for as long as the host follows the tool: while the page shows, and while the plugin's Live Activity is on. What the tool says unasked is dropped, except for what `changes` selects: a message that holds one of the listed scalars at each path means the tool's state changed, and the host asks again, four times a second at most. So a page and a Live Activity learn of a change when it happens, and nothing is asked while the tool is quiet. Without `changes`, an open page asks every two seconds. A tool that stays silent past the limit loses the connection with the question, and the next reading opens a new one.

Some tools keep what matters one question further. Give a column a `key`, the path of the scalar that names a row to the tool, and list `details`. Each detail is asked on the same connection, in order, about the first eight rows whose fields `match`: the host sends its `message` with the row's key in place of `{key}` and an ID of its own in place of `{request}`. The reply's `fields` and `counts` are added to the row, and the `history` scalars of each element of its `each` list become the row's `history`, 32 records at most. A later detail can match what an earlier one added. In a path, a number is a position in a list: `0` the first element, `-1` the last. Nothing but the key goes into a request, and the key never reaches a script.

```json
{
  "columns": [
    {"match": {"id": ["1"]}, "each": "result.items", "key": "id", "fields": {"state": "status"}, "title": "name"}
  ],
  "details": [
    {
      "match": {"state": ["active"]},
      "message": "{\"id\":\"{request}\",\"method\":\"steps\",\"params\":{\"item\":\"{key}\",\"limit\":4}}",
      "counts": {"questions": "result.steps.-1.questions"},
      "each": "result.steps",
      "history": {"type": "type"}
    }
  ]
}
```

### Usage with a saved sign-in

An `account` asks the tool's provider directly, so no tool has to run. The plan names where the sign-in is kept: a JSON `file` in the tool's folder, or a generic password in the login `keychain`. `values` gives names to scalars in that JSON, and a header refers to one as `{name}`. The plan must send every value it reads. The host sends one HTTPS GET to the fixed `url`, follows no redirect, and refreshes no more often than `interval`.

```json
{
  "credential": {"file": "auth.json", "values": {"token": "tokens.access_token"}},
  "url": "https://example.com/api/usage",
  "headers": {"Authorization": "Bearer {token}"},
  "interval": 180,
  "columns": [{"fields": {"used": "limit.used_percent", "reset": "limit.reset_at"}}]
}
```

The SDK adds the plan's ID to the `accounts` permission. Projected rows reach the transform as `service`, like the output of a command. A plan can declare both `account` and `service`: the host prefers the sign-in and runs the command only when that gives no reading, for example after the sign-in has expired. The host never refreshes a sign-in.

### Usage with the tool's command

A `service` runs the tool's own command with fixed `arguments` and an optional fixed `stdin`, and projects what it prints. The command gets a small environment of its own: `HOME`, `USER`, `LOGNAME` and the system's `PATH`, plus the tool's folder in `directoryVariable` when the user chose one. `environment` adds fixed variables, such as what keeps a tool from updating itself or reporting while it is only asked for usage. It cannot replace those the host sets.

```json
{
  "label": "Tool (tool) · Check usage",
  "arguments": ["usage", "--json"],
  "environment": {"TOOL_NO_UPDATE": "1"},
  "interval": 300,
  "columns": [{"match": {"status": ["ok"]}, "fields": {"used": "used_percent"}}]
}
```

## Publish from GitHub

1. Replace the example ID, name, repository and numeric owner and repository IDs in the manifest. Obtain both IDs with `gh api repos/OWNER/REPO --jq '[.owner.id,.id]'`. Names are limited to 48 UTF-8 bytes. Supported symbols are listed in [validate.ts](../src/validate.ts).
2. Run tests and review the generated output. Keep an encrypted backup of your private key in a secure location.
3. Generate the signing key once and package each release using the same key.

```sh
npx notch-plugin keygen "$HOME/.notch-signing/author.pem"
npx notch-plugin pack . "$HOME/.notch-signing/author.pem" ../my-page.notchplugin
```

4. Put the signed file in a local staging directory. Publish it with the site using the steps below. Never upload a private key.
5. Share your GitHub repository URL. Users can load the plugin list directly in **Settings → Plugins → Add Repository**.

## Publish a repository

One GitHub repository can offer multiple plugins. Give every package the same publisher key and matching repository metadata. Create a `repository-config.json` at the repository root. Use the [official configuration](https://github.com/NotchEngine/plugins/blob/main/repository-config.json) as a guide. The example below assumes the page lives in the `activity` directory on the main branch.

```json
{
  "repository": "your-account/your-repo",
  "name": "Your Plugins",
  "description": "What this repository offers, in a sentence.",
  "translations": {"zh-Hans": {"Your Plugins": "你的插件"}},
  "sequence": 1,
  "expires": 1830297600,
  "revoked": [],
  "packages": [{
    "file": "activity.notchplugin",
    "digest": "replace-with-the-64-character-lowercase-sha256",
    "source": "activity",
    "description": "See how many tasks are active."
  }]
}
```

From a repository root with the SDK installed, point the generator at a folder of reviewed release assets and the private key. It verifies signatures and digests without executing the plugin.

```sh
npx notch-repository ../release-assets "$HOME/.notch-signing/author.pem"
```

Commit `packages/`, `repository.json`, `index.html`, `.nojekyll` and `repository-config.json` together. Enable GitHub Pages on the main branch at the repository root. The generated list uses relative paths like `packages/dev.example.activity-v1.notchplugin`. Keep the original bytes for every published version. Change the version before rebuilding a package.

`name`, `description` and `translations` are optional. The app and the page show the name instead of `your-account/your-repo`, and the description below it. `translations` maps a language tag to translations of those two strings. All three are part of the signed list.

Increase the integer plugin version for each new release. Keep the repository sequence increasing across all releases.

The app shows a repository as official when it belongs to the NotchEngine organization on GitHub and its list is signed with that organization's key. No other key can sign a list under that organization's name, and that key signs nowhere else.

Share `https://your-account.github.io/your-repo/repository.json` and your public signing fingerprint. Users can open the web page, click **Add to NotchEngine**, or paste the URL in the app. The app verifies the list before offering any installation.

Increment the sequence for each change, renew the Unix expiration before it passes and keep every earlier revocation. Remove an unsafe entry and add its digest to `revoked`. Users confirm the publisher on first subscription. Community data permissions start disabled. A replacement key requires a new trust decision.
