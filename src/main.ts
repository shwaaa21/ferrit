import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { DevTools } from "@effect/ui-devtools"
import { App } from "./ui/App.ts"
import "./index.css"

const root = document.getElementById("root")

if (root === null) {
  throw new Error("missing #root element")
}

const Mounted = BrowserHost.mount(App, {}, root).pipe(
  Layer.provide(import.meta.env.DEV ? DevTools.layer() : Layer.empty),
)

Layer.launch(Mounted).pipe(Effect.runFork)
