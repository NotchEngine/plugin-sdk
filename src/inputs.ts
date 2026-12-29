import assert from "node:assert/strict"
import type { InputCatalog, InputPlan, Manifest, SettingControl, SettingsGroup } from "./api.js"

/** The catalog is the single source for permission targets and optional sections. */
export function applyInputs(manifest: Manifest, input: InputCatalog) {
  assert(manifest.sourceList && Array.isArray(input.plans) && input.plans.length)
  assert(Array.isArray(input.controls) && input.controls.length)
  assert(input.controls.every(c => (c.type === "directory" || c.type === "executable") &&
    Object.keys(c).every(k => k === "type" || k === "label")))
  const permissions = manifest.permissions
  const activity = permissions.activity ??= []
  const groups: SettingsGroup[] = []
  manifest.inputs = input.plans.map(({description, ...plan}) => {
    const {id, name, directory, service, account, files} = plan
    activity.push(id)
    // A tool's own record of its tasks is read under the activity permission.
    for (const file of files) if (!file.activityOnly) (permissions.files ??= []).push(directory + "/" + file.path)
    if (account) (permissions.accounts ??= []).push(id)
    if (service) (permissions.services ??= []).push(id)
    const controls = input.controls.filter(c => c.type !== "directory" || files.length)
      .map(({type, label}): SettingControl => type === "directory"
        ? {type, label, bind: `sources.${id}.directory`}
        : {type, label, bind: `sources.${id}.executable`})
    groups.push({id, source: id, title: name, ...(description !== undefined ? {description} : {}), controls})
    return plan
  })
  manifest.settings = [...groups, ...(manifest.settings ?? [])]
}

/** Each declared input can supply its own transform without a second registry. */
export function inputEntry(inputs: InputPlan[]) {
  const modules = inputs.map(({id}, i) => `import {render as f${i}} from "./inputs/${id}.ts"`)
  const handlers = inputs.map(({id}, i) => `[${JSON.stringify(id)}, f${i}]`)
  return [...modules, "const handlers = new Map([" + handlers.join(",") + "])",
    "globalThis.render = sample => handlers.get(sample.id)(sample)"].join("\n")
}
