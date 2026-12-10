import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"
import type { BrowserName, Device } from "../../../domain/autotest/AutoTestSettings.ts"
import { DEVICES, isBrowserName, isDevice } from "../../../domain/autotest/AutoTestSettings.ts"
import { sx } from "../../sx.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Browser, device and schedule for an auto test, as three selects.

const BROWSER_LABELS: Record<BrowserName, string> = { chromium: "Chromium (Chrome, Edge)", firefox: "Firefox", webkit: "WebKit (Safari)" }
const DEVICE_LABELS: Record<Device, string> = {
  desktop: "Desktop · 1920×1080",
  laptop: "Laptop · 1366×768",
  tablet: "Tablet · 820×1180",
  mobile: "Mobile · 390×844",
}

const styles = stylex.create({
  row: { display: "flex", flexWrap: "wrap", gap: 16 },
  field: { minWidth: 180 },
})

export const AutoTestSettingsFields = <M>(h: Html.H<M>, options: {
  readonly browsers: ReadonlyArray<BrowserName>
  readonly browser: BrowserName
  readonly device: Device
  readonly intervalMinutes: number
  readonly intervals: ReadonlyArray<number>
  readonly onBrowser: (value: BrowserName) => M
  readonly onDevice: (value: Device) => M
  readonly onInterval: (value: number) => M
}) => {
  const browsers = options.browsers.includes(options.browser) ? options.browsers : [...options.browsers, options.browser]
  return sx(h.div, styles.row).children(
    sx(h.label, fieldStyles.label, styles.field).children(
      "Browser",
      sx(h.select.attr("name", "browser").value(options.browser)
        .on("change", (payload) => options.onBrowser(isBrowserName(payload.value) ? payload.value : options.browser)), fieldStyles.select).children(
          ...browsers.map((b) => h.option.key(b).attr("value", b).children(BROWSER_LABELS[b])),
        ),
    ),
    sx(h.label, fieldStyles.label, styles.field).children(
      "Device",
      sx(h.select.attr("name", "device").value(options.device)
        .on("change", (payload) => options.onDevice(isDevice(payload.value) ? payload.value : options.device)), fieldStyles.select).children(
          ...DEVICES.map((d) => h.option.key(d).attr("value", d).children(DEVICE_LABELS[d])),
        ),
    ),
    sx(h.label, fieldStyles.label, styles.field).children(
      "Run every",
      sx(h.select.attr("name", "intervalMinutes").value(String(options.intervalMinutes))
        .on("change", (payload) => options.onInterval(Number(payload.value))), fieldStyles.select).children(
          ...options.intervals.map((m) => h.option.key(String(m)).attr("value", String(m)).children(m === 60 ? "hour" : `${m} minutes`)),
        ),
    ),
  )
}
