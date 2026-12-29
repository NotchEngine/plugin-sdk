/**
 * Privileged input plans are pinned to the signed copy shipped with the app. A path is a chain of
 * names. In a list, a number is a position: `0` the first element, `-1` the last.
 */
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
  /** The scalar that names a row to its tool, for the `details` of a `socket`. It stays in the host. */
  key?: string
}

/**
 * One more question about each listed row, asked on the same connection. The request is fixed:
 * only the row's key, as the tool gave it, goes in.
 */
export interface Detail {
  /** The rows to ask about: each named field holds one of the listed values. */
  match: Record<string, string[]>
  /** A text frame with `{request}` for the reply's ID and `{key}` for the row's key. */
  message: string
  /** Scalars and list lengths of the reply, added to the row. */
  fields?: Record<string, string>
  counts?: Record<string, string>
  /** A list in the reply. The `history` scalars of each element become one record of the row's history. */
  each?: string
  history?: Record<string, string>
}

export interface FileInput {
  id: string
  path: string
  format: "json" | "directory" | "lines" | "index" | "loopback" | "socket"
  activityOnly?: boolean
  /** What a `socket` says once when its connection opens, before any question: fixed text frames. */
  open?: string[]
  /** The question of a `socket`: fixed text frames, sent for each reading. Every column must `match` its reply. */
  messages?: string[]
  /** What a `socket` asks next about the rows of its first reply, in order. A column names their `key`. */
  details?: Detail[]
  /**
   * A selector for what the tool of a `socket` says unasked. A message that holds one of the
   * listed scalars at each path means its state changed, and the host reads again.
   */
  changes?: Record<string, string[]>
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
  /**
   * What starts the tool for one task, after which it quits: a subcommand such as `exec`, or an
   * option such as `--print`. A tool started that way is a task under way for as long as its
   * process lives, and comes as a row of the sample's `tasks`.
   */
  taskArguments?: string[]
  files: FileInput[]
  service?: {
    label: string, arguments: string[], stdin?: string, directoryVariable?: string,
    /** Fixed variables for the command, beside the few the host sets: what the tool needs to stay quiet. */
    environment?: Record<string, string>,
    interval: number, lines?: boolean, columns: Projection[]
  }
  /** Preferred over `service`: the host asks the provider itself, with the tool's saved sign-in. */
  account?: AccountQuery
}

/** A fixed HTTPS GET. Only the header values named `{name}` come from the sign-in. */
export interface AccountQuery {
  /** A JSON file in the tool's folder, or else a generic password in the login keychain. */
  credential: { file?: string, keychain?: string, values: Record<string, string> }
  url: string
  headers: Record<string, string>
  interval: number
  columns: Projection[]
}

/**
 * Only projected fields and optional history reach the transform. Private text stays native.
 * While the plugin's Live Activity is on, the host sets `front` to `"1"` on a row whose task
 * shows in the tab or app the user has in front.
 */
export type InputRecord = Readonly<Record<string, string>> & {
  readonly history?: readonly Readonly<Record<string, string>>[]
}
export interface InputSample {
  id: string
  running?: boolean
  /** One row for each process started with one of the plan's `taskArguments`. */
  tasks?: readonly InputRecord[]
  files: Readonly<Record<string, readonly InputRecord[]>>
  service?: readonly InputRecord[]
  pending?: boolean
}
export interface InputResult<T> { values: T, title?: string | undefined }
export interface Permissions {
  activity?: string[]
  files?: string[]
  network?: string[]
  accounts?: string[]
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

/**
 * Scalar bindings are readable in render. Only the host can resolve paths.
 * A control that `requires` a kind of permission is unavailable until one of that kind is granted.
 */
export type SettingControl = {label: string, requires?: keyof Permissions} & (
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
  /** The toggle that turns the plugin's Live Activity on. While it is on, the host follows the plugin's tools with the island closed. */
  liveActivity?: {bind: string}
}

export interface Fixture {
  input: Snapshot
  rows: number
  expected?: Page
}

export interface Snapshot<S extends string = string, T = {}> {
  readonly sources: readonly Source<S, T>[]
  /** The sources of the render before this one, while the host follows a Live Activity. */
  readonly previous?: readonly Source<S, T>[]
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
  /** Beside the notch while the island is closed, for as long as each render returns it. */
  activity?: Activity
  /** Shown once over the activity, for `duration` seconds (2 to 60). */
  notice?: Activity & {duration: number}
}
/** A status mark and a short text on each side of the notch. A new `id` replaces the one shown. */
export interface Activity {
  id: string
  indicator?: Row["indicator"]
  leading: string
  trailing: string
}
export interface Row {
  id: string
  title: string
  detail?: string
  indicator?: "active" | "waiting" | "idle" | "off" | "done"
  /** Only the native renderer can resolve this slot on a matching source row. */
  titleSlot?: string
  loadingMeters?: boolean
  note?: string
  meters?: Meter[]
  action?: string
  /** The row's own source ID: a click brings forward the app or terminal tab that runs its tool. */
  activate?: string
}
export interface Meter {
  label: string
  used: number
  tone: "normal" | "warning" | "critical"
  resetsAt?: number
}
