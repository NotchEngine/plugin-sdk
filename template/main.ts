import type { Render } from "@notchengine/plugin-sdk"
import { activityRow } from "./activity"

export const render: Render<"power"> = ({ sources, settings }) => ({
  rows: settings?.["show-battery"] === false ? [] : sources.map(activityRow),
  empty: "No sources available"
})
