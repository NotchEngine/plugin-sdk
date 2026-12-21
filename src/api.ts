/** Privileged input plans are pinned to the signed copy shipped with the app. */
export interface Projection {
  fields: Record<string, string>
  activityOnly?: boolean
  match?: Record<string, string[]>
  each?: string
  items?: string
  title?: string
  basename?: string
  /** Project array sizes without projecting elements. */
  counts?: Record<string, string>
  /** Collect up to 32 records following the most recent match in a line stream. */
  history?: { limit: number, reference?: string, columns: Projection[] }
}

export interface FileInput {
  id: string
  path: string
  format: "json" | "directory" | "lines" | "index" | "loopback"
  activityOnly?: boolean
  days?: number
  keySuffix?: number
  indexKey?: string
  pid?: string
  columns: Projection[]
  endpoint?: {
    port: string, token: string, header: string, path: string, headers: Record<string, string>
  }
}

export interface InputPlan {
  id: string
  name: string
  directory: string
  executable: string
  processes: {name: string, excludePath?: string, auxiliary?: boolean}[]
  files: FileInput[]
  service?: {
    label: string, arguments: string[], stdin?: string, directoryVariable?: string,
    interval: number, lines?: boolean, columns: Projection[]
  }
}

/** Only projected fields and optional history reach the transform. Private text stays native. */
export type InputRecord = Readonly<Record<string, string>> & {
  readonly history?: readonly Readonly<Record<string, string>>[]
}
export interface InputSample {
  id: string
  running?: boolean
  files: Readonly<Record<string, readonly InputRecord[]>>
  service?: readonly InputRecord[]
  pending?: boolean
}
export interface InputResult<T> { values: T, title?: string | undefined }
export interface Permissions {
  activity?: string[]
  files?: string[]
  network?: string[]
  services?: string[]
  system?: "power"[]
}

export type Render<S extends string = string, T = {}> = (input: Snapshot<S, T>) => Page

/** Named groups selectable in the native editor. Order follows the saved list. */
export interface SourceList {
  bind: string
  title: string
  addLabel: string
  emptyLabel: string
  maxItems: number
}

/** Optional authoring shorthand in inputs.json. Compiled to ordinary signed groups and permissions. */
export interface InputCatalog {
  controls: {type: "directory" | "executable", label: string}[]
  plans: (InputPlan & {description?: string})[]
}

export interface SettingsGroup {
  source?: string
  id: string
  title: string
  description?: string
  controls: SettingControl[]
}

type Choice = {id: string, label: string}

/** Scalar bindings are readable in render. Only the host can resolve paths. */
export type SettingControl = {label: string} & (
  | {type: "toggle", bind: string, defaultValue: boolean}
  | {type: "text", bind: string, defaultValue: string}
  | {type: "select", bind: string, defaultValue: string, options: Choice[]}
  | {type: "directory", bind: `sources.${string}.directory`}
  | {type: "executable", bind: `sources.${string}.executable`}
)

export interface Manifest {
  id: string
  name: string
  version: number
  api: 1
  symbol: "puzzlepiece.extension" | "waveform" | "chart.bar" | "chevron.left.forwardslash.chevron.right"
  repository: string
  ownerID: number
  repositoryID: number
  permissions: Permissions
  inputs?: InputPlan[]
  translations?: Record<string, Record<string, string>>
  settings?: SettingsGroup[]
  sourceList?: SourceList
}

export interface Fixture {
  input: Snapshot
  rows: number
  expected?: Page
}

export interface Snapshot<S extends string = string, T = {}> {
  readonly sources: readonly Source<S, T>[]
  /** Includes scalar settings and ordered source IDs. Paths stay in the app. */
  readonly settings?: Readonly<Record<string, boolean | string | readonly string[]>>
  /** Authorized JSON text keyed by exact file path or URL. Missing while unavailable. */
  readonly resources?: Readonly<Record<string, string>>
  /** A locally selected row action, cleared on the next selection or exit. */
  readonly selection?: string
}
export type Source<S extends string = string, T = {}> = {
  [K in S]: {readonly id: K, readonly name: string} & (K extends "power" ? {readonly battery?: Battery} : T)
}[S]

export interface Battery {
  readonly isOnExternalPower: boolean
  /** Charge from 0 to 1. Absent on Macs with no internal battery. */
  readonly batteryLevel?: number
}

export interface Page {
  rows: Row[]
  empty?: string
}
export interface Row {
  id: string
  title: string
  detail?: string
  indicator?: "active" | "waiting" | "idle" | "off"
  /** Only the native renderer can resolve this slot on a matching source row. */
  titleSlot?: string
  loadingMeters?: boolean
  note?: string
  meters?: Meter[]
  action?: string
}
export interface Meter {
  label: string
  used: number
  tone: "normal" | "warning" | "critical"
  resetsAt?: number
}
