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

- `activity` selects a registered source by ID. Private titles stay in the native view.
- `files` accepts exact JSON files under `~/Documents/` or `~/Library/Application Support/NotchEngine/Inputs/`. Use simple ASCII filenames without hidden components or links.
- `network` accepts fixed HTTPS GET URLs with full public domain names. No wildcard, IP literal, credentials, port, query, fragment or redirect is allowed.
- `system` supports `power`. The host reports external power and optional battery charge.
- `services` requires a registered, bundled command plan and a verified official publisher. Scripts cannot submit commands or arguments.

General JSON documents appear as optional text in `snapshot.resources?.[pathOrURL]`. Parse with `JSON.parse` and validate the data. Each document is limited to 8 KiB. A page can request up to four documents and 24 items total. Local files refresh every ten seconds and remote documents every minute while visible.

## Input plans and localization

An optional `translations.json` maps language tags to dictionaries of display strings. The SDK signs the dictionaries in the manifest. Use `{count}` for a numeric substitution.

Official integrations can use an [input catalog](../src/api.ts). Declare `sourceList` in the manifest and provide `inputs.json` with a shared array of path `controls` and an ordered `plans` array. Each plan describes process matches, projected file fields and any fixed local service operation. The SDK generates a settings group and permission targets for each plan. The plan's optional `description` appears in the settings group.

Export a pure `render` from `inputs/<id>.ts` for each plan. The SDK discovers these modules by ID and tests them with `transform-fixtures.json`. Add a plan and its module to extend the menu. See the [example catalog](https://github.com/NotchEngine/plugins/blob/main/agents/inputs.json). The app registers privileged operations only from signed official packages shipped with it. Adding an operation requires a reviewed bundled plan.

Only approved projections reach the isolated transform. Projected fields are strings. A line stream can also include a bounded history. Private text stays in the app, which resolves the opaque title reference for the matching row. Page code receives the transform's output via `sources`. It may set `loadingMeters` on any row while data is pending.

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

Increase the integer plugin version for each new release. Keep the repository sequence increasing across all releases.

Share `https://your-account.github.io/your-repo/repository.json` and your public signing fingerprint. Users can open the web page, click **Add to NotchEngine**, or paste the URL in the app. The app verifies the list before offering any installation.

Increment the sequence for each change, renew the Unix expiration before it passes and keep every earlier revocation. Remove an unsafe entry and add its digest to `revoked`. Users confirm the publisher on first subscription. Community data permissions start disabled. A replacement key requires a new trust decision.
