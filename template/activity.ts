import type { Row, Source } from "@notchengine/plugin-sdk"

export function activityRow({id, name, battery}: Source<"power">): Row {
  if (!battery) return {id, title: name}
  const row: Row = {id, title: name, detail: battery.isOnExternalPower ? "Plugged in" : "On battery"}
  const level = battery.batteryLevel
  if (level !== undefined) row.meters = [{label: "Charge", used: level, tone: level < 0.2 ? "warning" : "normal"}]
  return row
}
