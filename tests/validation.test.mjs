import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createPublicKey, verify, createHash } from "node:crypto"
import { applyInputs, inputEntry } from "../dist/inputs.js"
import { resolveSettings, validateManifest, validatePage } from "../dist/validate.js"

test("declarative settings bind scalar values and isolate native paths", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  const controls = [
    { type: "toggle", label: "Show usage", bind: "usage", defaultValue: true },
    { type: "text", label: "Title", bind: "title", defaultValue: "" },
    { type: "select", label: "Size", bind: "size", defaultValue: "xl",
      options: [{id: "s", label: "Small"}, {id: "xl", label: "Large"}] },
    { type: "directory", label: "Logs", bind: "sources.device.directory" },
    { type: "executable", label: "Program", bind: "sources.device.executable" }
  ]
  const page = fields => ({...m, permissions: {activity: ["device"], files: ["@device/report.json"]}, settings: [{id: "options", title: "Options", controls: fields}]})
  validateManifest(page(controls))
  assert.deepEqual({...resolveSettings(page(controls), {usage: false, title: "Example"})},
    {usage: false, title: "Example", size: "xl"})
  assert.throws(() => resolveSettings(page(controls), {size: "invalid"}))
  assert.throws(() => resolveSettings(page(controls), {"sources.device.directory": "/tmp"}))
  for (const invalid of [
    [...controls, controls[0]], [], [{...controls[0], type: "shell"}],
    [{...controls[0], defaultValue: "true"}], [{...controls[1], bind: "sources.device.directory"}],
    [{...controls[2], defaultValue: "missing"}], [{...controls[2], options: []}],
    [{...controls[3], bind: "sources.other.directory"}], [{...controls[3], defaultValue: "/tmp"}],
    [{...controls[4], bind: "sources.power.executable"}], [{...controls[4], defaultValue: "/bin/sh"}]
  ]) assert.throws(() => validateManifest(page(invalid)))
})

test("the npx entry creates a named project and refuses overwrites", t => {
  const root = mkdtempSync(join(tmpdir(), "notch-create-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, "My Plugin")
  const entry = JSON.parse(readFileSync("package.json")).bin["plugin-sdk"]
  execFileSync(process.execPath, [entry, dir, "--skip-install"])
  assert.equal(JSON.parse(readFileSync(join(dir, "manifest.json"))).id, "dev.example.my-plugin")
  assert.equal(JSON.parse(readFileSync(join(dir, "package.json"))).name, "my-plugin")
  writeFileSync(join(dir, "main.ts"), "user code")
  assert.notEqual(spawnSync(process.execPath, [entry, dir, "--skip-install"]).status, 0)
  assert.equal(readFileSync(join(dir, "main.ts"), "utf8"), "user code")
})

test("template, fixtures and publisher signature", t => {
  const root = mkdtempSync(join(tmpdir(), "notch-sdk-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cli = (...args) => execFileSync(process.execPath, ["dist/cli.js", ...args], {encoding: "utf8"})
  const dir = join(root, "page")
  const key = join(root, "key.pem")
  const output = join(root, "page.notchplugin")
  cli("create", dir)
  const scope = join(root, "node_modules", "@notchengine")
  mkdirSync(scope, { recursive: true })
  symlinkSync(process.cwd(), join(scope, "plugin-sdk"), "dir")
  cli("test", dir)
  const pub = cli("keygen", key).trim()
  cli("pack", dir, key, output)
  const {payload, signature} = JSON.parse(readFileSync(output))
  const publicKey = createPublicKey({format: "jwk", key: {kty: "OKP", crv: "Ed25519", x: Buffer.from(pub, "base64").toString("base64url")}})
  const bytes = Buffer.from(payload, "base64")
  assert(verify(null, bytes, publicKey, Buffer.from(signature, "base64")))
  const digest = createHash("sha256").update(readFileSync(output)).digest("hex")
  const configuration = {
    repository: "example/page", name: "Example <Pages>", description: "Pages & more", translations: {"zh-Hans": {"Pages & more": "页面"}},
    sequence: 1, expires: Math.floor(Date.now() / 1000) + 3600, revoked: [],
    packages: [{file: "page.notchplugin", digest, description: "Example <text>", source: "page"}]
  }
  writeFileSync(join(root, "repository-config.json"), JSON.stringify(configuration))
  execFileSync(process.execPath, [join(import.meta.dirname, "../dist/repository.js"), root, key], { cwd: root })
  const index = JSON.parse(readFileSync(join(root, "repository.json")))
  assert.equal(index.key, pub)
  const { downloadURL } = JSON.parse(Buffer.from(index.payload, "base64")).packages[0]
  assert.equal(downloadURL, "packages/dev.example.page-v1.notchplugin")
  assert(readFileSync(join(root, downloadURL)).equals(readFileSync(output)))
  const html = readFileSync(join(root, "index.html"), "utf8")
  assert(html.includes("https://example.github.io/page/repository.json"))
  assert(html.includes("notchengine://add-repository?url="))
  assert(verify(null, Buffer.from(index.payload, "base64"), publicKey, Buffer.from(index.signature, "base64")))
  assert(readFileSync(join(root, "index.html"), "utf8").includes("Example &lt;text&gt;"))
  // The repository's own name and description are signed with the list and shown on the page.
  const signed = JSON.parse(Buffer.from(index.payload, "base64"))
  assert.deepEqual([signed.name, signed.description, signed.translations], [configuration.name, configuration.description, configuration.translations])
  assert(html.includes("<h1>Example &lt;Pages&gt;</h1><p>Pages &amp; more</p>") && html.includes("<title>Example &lt;Pages&gt; for NotchEngine</title>"))
  const sign = changes => {
    writeFileSync(join(root, "repository-config.json"), JSON.stringify({...configuration, ...changes}))
    return spawnSync(process.execPath, [join(import.meta.dirname, "../dist/repository.js"), root, key], { cwd: root }).status
  }
  for (const changes of [{name: ""}, {description: "a\nb"}, {translations: {"zh-Hans": {"Other": "其他"}}},
    {repository: "NotchEngine/page"}]) assert.notEqual(sign(changes), 0)
  assert.equal(sign({name: undefined, description: undefined, translations: undefined}), 0)
  assert(readFileSync(join(root, "index.html"), "utf8").includes("<h1>Plugin library</h1><p>Add this repository"))
  const program = JSON.parse(bytes).source
  assert(!program.includes("node_modules") && !program.includes("import "))
  writeFileSync(join(dir, "activity.ts"), "export const activityRow = () => ({ id: 42, title: false })")
  const check = spawnSync(process.execPath, ["dist/cli.js", "check", dir], {encoding: "utf8"})
  assert.notEqual(check.status, 0)
  assert.match(check.stdout, /error TS/)
  writeFileSync(join(dir, "activity.ts"), `
    import type { Source, Row } from "@notchengine/plugin-sdk"
    export function activityRow(source: Source<"device" | "power">): Row {
      if (source.id === "power") return { id: "stats", title: String(source.activity) }
      return { id: "stats", title: source.name }
    }`)
  const mixed = spawnSync(process.execPath, ["dist/cli.js", "check", dir], {encoding: "utf8"})
  assert.notEqual(mixed.status, 0)
  assert.match(mixed.stdout, /Property 'activity' does not exist/)
  bytes[0] ^= 1
  assert(!verify(null, bytes, publicKey, Buffer.from(signature, "base64")))
})

test("reserve local service calls for official publishers", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  m.permissions = {services: ["device"]}
  m.inputs = [{id: "device", name: "Device", directory: "~/.device", executable: "device",
    processes: [{name: "device"}], files: [], service: {arguments: ["status"], label: "View status", interval: 60, columns: [{fields: {level: "percent"}}]}}]
  assert.throws(() => validateManifest(m))
  m.id = "com.boar.notch.test"
  validateManifest(m, true)
  // A plan may add fixed variables for its command. It cannot replace what the host sets.
  const service = m.inputs[0].service
  m.inputs[0].service = {...service, directoryVariable: "DEVICE_DIR", environment: {DEVICE_NO_UPDATE: "1", DEVICE_QUIET: "true"}}
  validateManifest(m, true)
  for (const environment of [{}, {PATH: "/tmp"}, {HOME: "/tmp"}, {DEVICE_DIR: "/tmp"}, {DYLD_INSERT_LIBRARIES: "x"},
    {quiet: "1"}, {DEVICE_QUIET: ""}, {DEVICE_QUIET: "a\nb"}, {DEVICE_QUIET: 1}, ["DEVICE_QUIET"],
    Object.fromEntries(Array.from({length: 9}, (_, i) => ["DEVICE_" + i, "1"]))]) {
    m.inputs[0].service = {...service, directoryVariable: "DEVICE_DIR", environment}
    assert.throws(() => validateManifest(m, true))
  }
  m.inputs[0].service = service
  m.permissions.services = ["shell"]
  assert.throws(() => validateManifest(m, true))
})

test("validate file paths, HTTPS destinations and host capabilities", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  validateManifest(m)
  validateManifest({...m, permissions: {files: ["~/Documents/data.json"], network: ["https://example.org/data.json"]}})
  for (const permissions of [
    {files: ["@folder/../data.json"]}, {files: ["@folder/.secret.json"]}, {files: ["~/.ssh/config"]}, {files: ["~/Documents/../hidden.json"]}, {network: ["https://localhost/"]},
    {network: ["https://127.0.0.1/a"]}, {network: ["https://user@example.org/"]}, {network: ["https://example.org/a?x=1"]},
    {network: ["https://*.example.org/"]}, {system: ["device"]}, {activity: ["power"]}, {services: ["terminal"]},
    {files: Array.from({length: 5}, (_, id) => "~/Documents/" + id + ".json")}, {command: ["echo"]}
  ]) assert.throws(() => validateManifest({...m, permissions}))
  assert.throws(() => validatePage({rows: [{id: "power", title: "Power", titleSlot: "power"}]}))
})

test("reject malformed native output", () => {
  const row = {id: "device", title: "Device"}
  assert.throws(() => validatePage({rows: [row, row]}))
  assert.throws(() => validatePage({rows: [{...row, titleSlot: "other"}]}))
  assert.throws(() => validatePage({rows: [{...row, meters: [{label: "Quota", used: 2, tone: "normal"}]}]}))
})


test("input catalogs generate optional controls and permission scopes for new entries", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  m.id = "com.boar.notch.test"
  m.sourceList = {bind: "devices", title: "Devices", addLabel: "Add device", emptyLabel: "Select a device", maxItems: 3}
  const plans = Array.from({length: 4}, (_, i) => ({
    id: "sensor-" + i, name: "Sensor " + i, directory: "~/.sensor" + i, executable: "reading",
    processes: [{name: "reading"}], files: [{id: "value", path: "current.json", format: "json", columns: [{fields: {v: "v"}}]}]
  }))
  applyInputs(m, {plans, controls: [{type: "directory", label: "Folder"}, {type: "executable", label: "Reader"}]})
  validateManifest(m, true)
  assert.deepEqual(m.permissions.activity, plans.map(p => p.id))
  assert.equal(m.permissions.files[3], "~/.sensor3/current.json")
  assert.equal(m.settings[3].source, "sensor-3")
  assert.equal(m.settings[3].controls[0].bind, "sources.sensor-3.directory")
  assert.match(inputEntry(m.inputs), /inputs\/sensor-3\.ts/)
  assert.deepEqual(resolveSettings(m).devices, plans.slice(0, 3).map(p => p.id))
  for (const devices of [[], ["sensor-3"], ["sensor-2", "sensor-0"]]) {
    assert.deepEqual(resolveSettings(m, {devices}).devices, devices)
  }
  for (const devices of ["sensor-3", ["unknown"], ["sensor-0","sensor-0"], plans.map(p => p.id)]) {
    assert.throws(() => resolveSettings(m, {devices}))
  }
  for (const changes of [{bind: "show-battery"}, {maxItems: 0}, {maxItems: 13}, {title: ""}]) {
    assert.throws(() => validateManifest({...m, sourceList: {...m.sourceList, ...changes}}, true))
  }
  const bad = structuredClone(m)
  bad.settings[0].source = "sensor-3"
  assert.throws(() => validateManifest(bad, true))
  assert.throws(() => validateManifest({...m, sourceList: undefined}, true))
})

test("ordinary plugins can select bound folders without privileged plans", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  m.permissions = {files: ["@local/report.json"]}
  m.settings = [{id: "first", title: "Local", source: "local", controls: [
    {type: "directory", bind: "sources.local.directory", label: "Folder"},
    {type: "toggle", bind: "totals", label: "Show totals", defaultValue: true}
  ]}]
  m.sourceList = {bind: "shown", title: "Reports", addLabel: "Add", emptyLabel: "No reports", maxItems: 2}
  validateManifest(m)
  assert.deepEqual({...resolveSettings(m)}, {shown: ["local"], totals: true})
  assert.deepEqual({...resolveSettings(m, {shown: []})}, {shown: []})
  assert.throws(() => resolveSettings(m, {shown: [], totals: true}))
  assert.throws(() => validateManifest({...m, api: 2}))
})

test("bounded line history and waiting indicators", () => {
  validatePage({rows: [{id: "sensor", title: "Sensor", indicator: "waiting"}]})
  assert.throws(() => validatePage({rows: [{id: "sensor", title: "Sensor", indicator: "unknown"}]}))
  const m = JSON.parse(readFileSync("template/manifest.json"))
  m.id = "com.boar.notch.test"
  m.permissions = {files: ["~/.sensor/data"]}
  const history = {limit: 3, reference: "key", columns: [{fields: {amount: "value"}}]}
  const file = {id: "data", path: "data", format: "lines", columns: [{fields: {batch: "batch"}, history}]}
  m.inputs = [{id: "sensor", name: "Sensor", directory: "~/.sensor", executable: "sensor",
    processes: [{name: "sensor"}], files: [file]}]
  validateManifest(m, true)
  for (const limit of [0, 33]) {
    history.limit = limit
    assert.throws(() => validateManifest(m, true))
  }
  history.limit = 1
  const column = history.columns[0]
  for (const invalid of [{history: {}}, {each: "groups"}, {title: "name"}, {counts: {size: 1}}, {counts: {amount: "items"}}]) {
    history.columns[0] = {...column, ...invalid}
    assert.throws(() => validateManifest(m, true))
  }
  history.columns[0] = {...column, counts: {size: "items"}}
  validateManifest(m, true)
  file.format = "json"
  assert.throws(() => validateManifest(m, true))
})

test("control sockets and saved sign-ins are fixed requests", () => {
  const m = JSON.parse(readFileSync("template/manifest.json"))
  m.id = "com.boar.notch.test"
  m.sourceList = {bind: "tools", title: "Tools", addLabel: "Add tool", emptyLabel: "Select a tool", maxItems: 1}
  const column = {match: {id: ["1"]}, each: "result.items", fields: {state: "status"}, title: "name"}
  const socket = {id: "threads", path: "control/tool.sock", format: "socket", activityOnly: true,
    messages: ['{"id":1,"method":"list"}'], columns: [column]}
  const account = {credential: {file: "auth.json", values: {token: "tokens.access", team: "tokens.team"}},
    url: "https://usage.example.com/v1/limits", headers: {Authorization: "Bearer {token}", "X-Team": "{team}"},
    interval: 180, columns: [{fields: {used: "limit.used_percent"}}]}
  const build = (files, extra = {}) => {
    const manifest = structuredClone(m)
    applyInputs(manifest, {controls: [{type: "directory", label: "Folder"}], plans: [{id: "tool", name: "Tool",
      directory: "~/.tool", executable: "tool", processes: [{name: "tool"}], files, ...extra}]})
    return manifest
  }
  const manifest = build([socket], {account})
  validateManifest(manifest, true)
  // What starts the tool for one task is named by the plan: a subcommand or an option.
  validateManifest(build([socket], {taskArguments: ["exec", "e", "-p", "--print"]}), true)
  for (const taskArguments of [[], ["Exec"], ["exec now"], ["---x"], ["-"], Array(9).fill("exec"), "exec"]) {
    assert.throws(() => validateManifest(build([socket], {taskArguments}), true))
  }
  // The control socket is the tool's own record of its tasks, so the activity permission covers it.
  assert.deepEqual(manifest.permissions.activity, ["tool"])
  assert.equal(manifest.permissions.files, undefined)
  assert.deepEqual(manifest.permissions.accounts, ["tool"])
  const listed = structuredClone(manifest)
  listed.permissions.files = ["~/.tool/control/tool.sock"]
  assert.throws(() => validateManifest(listed, true))
  assert.equal(manifest.permissions.services, undefined)
  validateManifest(build([socket], {account: {...account, credential: {keychain: "Tool-credentials", values: account.credential.values}}}), true)
  for (const changes of [{messages: undefined}, {messages: []}, {messages: ["line\nbreak"]}, {activityOnly: false},
    {columns: [{...column, match: undefined}]}, {columns: [{...column, match: {}}]}, {path: "../tool.sock"}]) {
    assert.throws(() => validateManifest(build([{...socket, ...changes}]), true))
  }
  // A socket may say something once when its connection opens, and name what tells of a change of state.
  const kept = {...socket, open: ['{"id":0,"method":"hello"}', '{"method":"ready"}'], changes: {method: ["status/changed", "closed"]}}
  validateManifest(build([kept]), true)
  for (const changes of [{open: []}, {open: ["line\nbreak"]}, {open: Array(9).fill("{}")}, {open: "{}"}, {changes: {}},
    {changes: {method: []}}, {changes: {method: ["a\nb"]}}, {changes: {method: "changed"}}, {changes: ["changed"]},
    {changes: {a: ["x"], b: ["x"], c: ["x"], d: ["x"], e: ["x"]}}, {changes: {method: Array(17).fill("x")}}]) {
    assert.throws(() => validateManifest(build([{...kept, ...changes}]), true))
  }
  // A detail asks about each row it selects, by the row's key, in a request the plan fixes.
  const detail = {match: {state: ["active", "idle"]}, fields: {turn: "result.data.0.status"}, counts: {asked: "result.data.0.items.-1.questions"},
    message: '{"id":"{request}","method":"turns","params":{"thread":"{key}"}}'}
  const recent = {match: {asked: ["1", "2"]}, each: "result.data", history: {type: "item.type", at: "item.startedAtMs"},
    message: '{"id":"{request}","method":"items","params":{"thread":"{key}"}}'}
  const keyed = {...socket, columns: [{...column, key: "id"}]}
  validateManifest(build([{...keyed, details: [detail, recent]}]), true)
  for (const details of [[], [detail, detail, detail, detail, detail], [{...detail, match: {}}], [{...detail, match: {State: ["x"]}}],
    [{...detail, message: '{"id":"{request}"}'}], [{...detail, message: '{"id":"{request}","a":"{key}","b":"{key}"}'}],
    [{...detail, message: '{"id":{request},"thread":"{key}"}'}], [{...detail, fields: undefined, counts: undefined}],
    [{...detail, fields: {title: "result.name"}}], [{...detail, counts: {turn: "result.data"}}],
    [{...recent, each: undefined}], [{...recent, history: undefined}], [{...recent, history: {}}], [{...recent, history: {front: "item.front"}}]]) {
    assert.throws(() => validateManifest(build([{...keyed, details}]), true))
  }
  // Without a key there is nothing to ask about, and only a socket is asked.
  assert.throws(() => validateManifest(build([{...socket, details: [detail]}]), true))
  const file = {id: "report", path: "status.json", format: "json", columns: [{fields: {level: "level"}}]}
  assert.throws(() => validateManifest(build([{...file, columns: [{...file.columns[0], key: "id"}]}]), true))
  assert.throws(() => validateManifest(build([{...file, path: "folder/status.json"}]), true))
  assert.throws(() => validateManifest(build([{...file, messages: socket.messages}]), true))
  assert.throws(() => validateManifest(build([{...file, open: kept.open}]), true))
  assert.throws(() => validateManifest(build([{...file, changes: kept.changes}]), true))
  for (const changes of [{url: "http://usage.example.com/v1/limits"}, {url: "https://usage.example.com/v1/limits?x=1"},
    {url: "https://localhost/limits"}, {interval: 30}, {columns: []},
    {credential: {values: account.credential.values}}, {credential: {...account.credential, keychain: "Tool"}},
    {credential: {file: "../auth.json", values: account.credential.values}},
    {credential: {file: "auth.json", values: {...account.credential.values, refresh: "tokens.refresh"}}},
    {headers: {...account.headers, "X-Other": "{other}"}}, {headers: {Authorization: "Bearer {token}", Cookie: "{team}"}},
    {headers: {Authorization: "Bearer {token}", "X-Team": "{team}\nX-Other: 1"}}]) {
    assert.throws(() => validateManifest(build([socket], {account: {...account, ...changes}}), true))
  }
  // Only an official publisher may use a sign-in, and only through a plan that declares one.
  const community = structuredClone(manifest)
  community.id = "dev.example.tool"
  assert.throws(() => validateManifest(community))
  const undeclared = build([socket])
  undeclared.permissions.accounts = ["tool"]
  assert.throws(() => validateManifest(undeclared, true))
})

test("live activities, notices, row activation and settings that need a permission", () => {
  const row = {id: "device", title: "Device"}
  const activity = {id: "waiting", indicator: "waiting", leading: "Device", trailing: "Waiting"}
  validatePage({rows: [{...row, activate: "device", indicator: "done"}], activity, notice: {...activity, id: "done", duration: 10}})
  for (const page of [
    {rows: [row], activity: {...activity, duration: 10}}, {rows: [row], notice: activity}, {rows: [row], notice: {...activity, duration: 1}},
    {rows: [row], notice: {...activity, duration: 61}}, {rows: [row], activity: {...activity, leading: ""}},
    {rows: [row], activity: {...activity, trailing: "x".repeat(33)}}, {rows: [row], activity: {...activity, indicator: "busy"}},
    {rows: [row], activity: {...activity, id: "Not An ID"}}, {rows: [{...row, activate: "other"}]},
    {rows: [{...row, activate: "device", action: "toggle"}]}
  ]) assert.throws(() => validatePage(page))

  const m = JSON.parse(readFileSync("template/manifest.json"))
  const toggle = {type: "toggle", bind: "live", label: "Show Live Activity", defaultValue: true, requires: "activity"}
  const page = (changes = {}) => ({...m, permissions: {activity: ["device"]}, liveActivity: {bind: "live"},
    settings: [{id: "display", title: "Display", controls: [toggle]}], ...changes})
  validateManifest(page())
  for (const changes of [{liveActivity: {bind: "other"}}, {permissions: {system: ["power"]}},
    {settings: [{id: "display", title: "Display", controls: [{...toggle, type: "text", defaultValue: ""}]}]},
    {settings: [{id: "display", title: "Display", controls: [{...toggle, requires: "network"}]}]}]) {
    assert.throws(() => validateManifest(page(changes)))
  }
})
