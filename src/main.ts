import { Router } from "@effect/ui"
import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { DevTools } from "@effect/ui-devtools"
import { App } from "./ui/App.ts"
import { AppRoute } from "./ui/routes.ts"
import "./index.css"

const root = document.getElementById("root")

if (root === null) {
  throw new Error("missing #root element")
}

// The Router is the only platform Layer; App provides its own domain Layers.
// `Router.props` reads the first route from the URL; `/*` catches the rest.
const Mounted = BrowserHost.mount(App, Router.props(AppRoute), root).pipe(
  Layer.provide([
    BrowserRouter.layer({ routes: AppRoute }),
    import.meta.env.DEV ? DevTools.layer() : Layer.empty,
  ]),
)

Layer.launch(Mounted).pipe(Effect.runFork)
