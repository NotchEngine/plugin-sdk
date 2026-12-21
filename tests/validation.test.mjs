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
    repository: "example/page", sequence: 1, expires: Math.floor(Date.now() / 1000) + 3600, revoked: [],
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
