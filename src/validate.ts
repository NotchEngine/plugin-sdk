import { type Manifest, type Page, type Projection } from "./api.js"
import assert from "node:assert/strict"

const short = (s: unknown, max: number) => typeof s === "string" && s.trim() && Buffer.byteLength(s) <= max && !/[\p{Cc}\p{Cf}]/u.test(s)
const identifier = (s: unknown) => typeof s === "string" && /^[a-z0-9][a-z0-9.-]{0,63}$/.test(s)
const integer = (n: number) => Number.isSafeInteger(n) && n > 0

function validateCounts(column: Projection) {
  if (column.counts === undefined) return
  assert(column.counts && typeof column.counts === "object" && !Array.isArray(column.counts))
  for (const [name, path] of Object.entries(column.counts)) {
    assert(short(name, 64) && short(path, 256) && !Object.hasOwn(column.fields, name))
  }
}

export function validateManifest(m: Manifest, official = false) {
  assert.equal(m.api, 1)
  assert(integer(m.version) && integer(m.ownerID) && integer(m.repositoryID))
  assert.equal(official, m.id.startsWith("com.boar.notch."), "The official ID prefix is reserved")
  assert(identifier(m.id) && m.id.includes(".") && short(m.name, 48))
  assert(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(m.repository))
  assert(["puzzlepiece.extension", "waveform", "chart.bar", "chevron.left.forwardslash.chevron.right"].includes(m.symbol))
  const inputs = m.permissions
  assert(inputs && typeof inputs === "object" && !Array.isArray(inputs))
  const plans = m.inputs ?? []
  assert(Array.isArray(plans) && plans.length <= 12 && (official || !plans.length))
  assert(new Set(plans.map(p => p.id)).size === plans.length)
  const adapters = new Set<string>()
  for (const p of plans) {
    assert(identifier(p.id) && p.id !== "power" && short(p.name, 48))
    assert(/^~\/(?:\.?[\w-]+\/)*\.?[\w-]+$/.test(p.directory))
    assert(/^[a-zA-Z0-9_-]+$/.test(p.executable))
    assert(p.processes.length && p.processes.every(item => short(item.name, 16)))
    assert(Array.isArray(p.files) && new Set(p.files.map(f => f.id)).size === p.files.length)
    for (const f of p.files) {
      assert(identifier(f.id) && /^[\w-]+(?:\.[\w-]+)*$/.test(f.path))
      const path = p.directory + "/" + f.path
      assert(!adapters.has(path) && inputs.files?.includes(path))
      adapters.add(path)
      assert(["json", "directory", "lines", "index", "loopback"].includes(f.format))
      assert(f.columns.length > 0 && f.columns.length <= 8)
      f.columns.forEach(validateCounts)
      const histories = f.columns.flatMap(c => c.history === undefined ? [] : [c.history])
      if (histories.length) {
        assert(f.format === "lines" && histories.length === 1)
        const history = histories[0]!
        assert(history && integer(history.limit) && history.limit <= 32)
        if (history.reference !== undefined) assert(short(history.reference, 256))
        assert(Array.isArray(history.columns) && history.columns.length > 0 && history.columns.length <= 8)
        for (const item of history.columns) {
          assert(item.history === undefined && item.title === undefined && item.basename === undefined)
          assert(item.each === undefined && item.items === undefined)
          validateCounts(item)
        }
      }
      if (f.format === "loopback") assert(f.pid && f.activityOnly && f.endpoint && /^\/[a-zA-Z0-9_./-]+$/.test(f.endpoint.path))
      if (f.days !== undefined) assert(integer(f.days) && f.days <= 14)
    }
    if (p.service) {
      for (const column of p.service.columns) {
        assert(column.history === undefined)
        validateCounts(column)
      }
      assert(inputs.services?.includes(p.id) && short(p.service.label, 96))
      assert(p.service.interval >= 60 && p.service.interval <= 3600 && p.service.columns.length)
      assert(p.service.arguments.length <= 32 && p.service.arguments.every(a => typeof a === "string" && a.length < 256 && !a.includes("\0")))
      if (p.service.stdin) assert(Buffer.byteLength(p.service.stdin) <= 4096)
      if (p.service.directoryVariable) assert(/^[A-Z][A-Z0-9_]*_DIR$/.test(p.service.directoryVariable))
    }
  }
  for (const [locale, entries] of Object.entries(m.translations ?? {})) {
    assert(/^[a-zA-Z-]{2,24}$/.test(locale))
    for (const [key, value] of Object.entries(entries)) assert(short(key, 256) && short(value, 512))
  }
  let count = 0, documents = 0
  for (const [kind, items] of Object.entries(inputs)) {
    assert(["activity", "system", "files", "network", "services"].includes(kind))
    assert(Array.isArray(items) && items.length === new Set(items).size)
    count += items.length
    for (const item of items) {
      assert(typeof item === "string" && short(item, 256))
      switch (kind) {
        case "activity": assert(identifier(item) && item !== "power"); break
        case "system": assert(item === "power"); break
        case "services": assert(official && plans.some(p => p.id === item && p.service)); break
        case "files":
          if (adapters.has(item)) break
          documents++
          if (/^@[a-z0-9][a-z0-9.-]*\/[A-Za-z0-9_-][A-Za-z0-9 ._-]*\.json$/.test(item)) {
            const binding = "sources." + item.slice(1, item.indexOf("/")) + ".directory"
            assert(m.settings?.some(g => g.controls.some(c => c.type === "directory" && c.bind === binding)))
            break
          }
          assert((item.startsWith("~/Documents/") || item.startsWith("~/Library/Application Support/NotchEngine/Inputs/")) && item.endsWith(".json"))
          assert(item.slice(2).split("/").every(part => /^[A-Za-z0-9_-][A-Za-z0-9 ._-]*$/.test(part) && !part.endsWith(" ")))
          break
        case "network": {
          documents++
          const url = new URL(item)
          assert(item === "https://" + url.hostname + url.pathname)
          assert(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname))
          assert(!/\.(local|localhost|internal|home|arpa|lan)$/.test(url.hostname))
          assert(/^\/[A-Za-z0-9_./-]*$/.test(url.pathname) && !url.pathname.includes("..") && !url.pathname.includes("//"))
          break
        }
      }
    }
  }
  assert(count <= 24 && documents <= 4)
  if (m.settings !== undefined || m.sourceList !== undefined) validateSettings(m)
}

function validateSettings({settings, permissions, inputs, sourceList}: Manifest) {
  assert(Array.isArray(settings) && settings.length <= 16)
  assert(new Set(settings.map(g => g.id)).size === settings.length, "Duplicate settings group")
  const bindings = new Set<string>()
  const sources = new Set<string>()
  if (sourceList !== undefined) {
    const {bind, title, addLabel, emptyLabel, maxItems} = sourceList
    assert(identifier(bind) && !bind.startsWith("sources.") && short(title, 64))
    assert(short(addLabel, 64) && short(emptyLabel, 192) && integer(maxItems) && maxItems <= 12)
    bindings.add(bind)
  }
  for (const group of settings) {
    const source = group.source
    if (source !== undefined) {
      assert(sourceList && identifier(source) && !sources.has(source))
      assert(permissions.activity?.includes(source) || permissions.system?.some(id => id === source) ||
        permissions.services?.includes(source) || permissions.files?.some(path => path.startsWith("@" + source + "/")))
      sources.add(source)
    }
    assert(identifier(group.id) && short(group.title, 64))
    if (group.description !== undefined) assert(short(group.description, 192))
    assert(Array.isArray(group.controls) && group.controls.length)
    for (const field of group.controls) {
      const {bind, label, type} = field
      assert(short(label, 96) && identifier(bind) && !bindings.has(bind), "Invalid or duplicate binding")
      bindings.add(bind)
      assert(bindings.size <= 32)
      if (type !== "select") assert(!("options" in field))
      if (type === "directory" || type === "executable") {
        assert(!("defaultValue" in field), "Only users can choose local paths")
        const source = bind.slice("sources.".length, -(type.length + 1))
        assert(group.source === undefined || group.source === source)
        assert(identifier(source) && source !== "power" && bind === "sources." + source + "." + type)
        if (type === "directory") {
          assert(permissions.files?.some(file => file.startsWith("@" + source + "/")) ||
            inputs?.some(p => p.id === source && p.files.length), "Missing matching file")
        } else {
          assert(permissions.activity?.includes(source) || permissions.services?.some(id => id === source),
            "Missing matching activity or service")
        }
        continue
      }
      assert(!bind.startsWith("sources."), "Reserved host binding")
      switch (type) {
        case "toggle": assert.equal(typeof field.defaultValue, "boolean"); break
        case "text": assert(field.defaultValue === "" || short(field.defaultValue, 256)); break
        case "select":
          assert(Array.isArray(field.options) && field.options.length >= 2 && field.options.length <= 12)
          assert(field.options.every(o => identifier(o.id) && short(o.label, 64)))
          assert(new Set(field.options.map(o => o.id)).size === field.options.length)
          assert(field.options.some(o => o.id === field.defaultValue))
          break
        default: assert.fail("Unknown setting control")
      }
    }
  }
  if (sourceList) {
    assert(sources.size > 0, "No selectable groups")
    assert(inputs?.every(plan => sources.has(plan.id)) ?? true, "Unlisted input")
  }
}

/** Match the app's script input in preview, without supplying any local bindings. */
export function resolveSettings(manifest: Manifest, values: Readonly<Record<string, string | boolean | readonly string[]>> = {}) {
  const result: Record<string, string | boolean | readonly string[]> = Object.create(null)
  const list = manifest.sourceList
  let selected: Set<string> | undefined
  if (list) {
    const available = manifest.settings?.flatMap(group => group.source ? [group.source] : []) ?? []
    const ids = Object.hasOwn(values, list.bind) ? values[list.bind] : available.slice(0, list.maxItems)
    assert(Array.isArray(ids) && ids.length <= list.maxItems && new Set(ids).size === ids.length)
    assert(ids.every(id => available.includes(id)), "Unknown source")
    selected = new Set(ids)
    result[list.bind] = ids
  }
  for (const group of manifest.settings ?? []) {
    if (group.source && !selected?.has(group.source)) continue
    for (const field of group.controls) {
      if (field.type === "directory" || field.type === "executable") continue
      const value = Object.hasOwn(values, field.bind) ? values[field.bind]! : field.defaultValue
      assert(!Array.isArray(value))
      if (field.type === "toggle") assert.equal(typeof value, "boolean")
      if (field.type === "text") assert(value === "" || short(value, 256))
      if (field.type === "select") assert(field.options.some(o => o.id === value))
      result[field.bind] = value
    }
  }
  for (const id of Object.keys(values)) assert(Object.hasOwn(result, id), "Undeclared setting in fixture")
  return Object.keys(result).length ? result : undefined
}

export function validatePage(page: Page) {
  assert(page && Array.isArray(page.rows) && page.rows.length <= 3)
  assert(new Set(page.rows.map(r => r.id)).size === page.rows.length)
  if (page.empty !== undefined) assert(short(page.empty, 128))
  for (const row of page.rows) {
    assert(identifier(row.id) && short(row.title, 64))
    for (const text of [row.detail, row.note]) if (text !== undefined) assert(short(text, 128))
    if (row.action !== undefined) assert(identifier(row.action))
    if (row.indicator !== undefined) assert(["active", "waiting", "idle", "off"].includes(row.indicator))
    if (row.titleSlot !== undefined) {
      assert(row.id === row.titleSlot && row.id !== "power")
    }
    if (row.loadingMeters !== undefined) assert.equal(typeof row.loadingMeters, "boolean")
    const meters = row.meters ?? []
    assert(Array.isArray(meters) && meters.length <= 2)
    for (const m of meters) {
      assert(short(m.label, 32) && Number.isFinite(m.used) && m.used >= 0 && m.used <= 1)
      assert(["normal", "warning", "critical"].includes(m.tone))
      if (m.resetsAt !== undefined) assert(Number.isFinite(m.resetsAt) && m.resetsAt > 0 && m.resetsAt <= 4102444800)
    }
  }
}
