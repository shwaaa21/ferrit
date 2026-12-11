import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

// A tiny shop served from the test process, so browser tests need no internet.
// Each page exists to exercise one runner behaviour (docs/auto-tests.md §5.11).

const page = (title: string, body: string, extraHead = ""): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>${extraHead}
<style>body{font-family:sans-serif;margin:24px} .hidden{display:none}</style></head>
<body>${body}</body></html>`

const BANNER = `
<div id="onetrust-banner-sdk" style="position:fixed;left:0;right:0;bottom:0;padding:16px;background:#eee">
  We use cookies.
  <button id="onetrust-accept-btn-handler">Accept All Cookies</button>
  <button id="onetrust-reject-all-handler">Reject All</button>
</div>
<script>
  for (const id of ["onetrust-accept-btn-handler", "onetrust-reject-all-handler"]) {
    document.getElementById(id).addEventListener("click", () => {
      document.cookie = "consent=" + (id.includes("accept") ? "yes" : "no")
      document.getElementById("onetrust-banner-sdk").remove()
    })
  }
</script>`

const ROUTES: Record<string, (url: URL) => { status?: number; html: string }> = {
  "/": () => ({
    html: page("Ferrit Shop", `
      <h1>Ferrit Shop</h1>
      <nav><a href="/basket">Basket <span class="count">0</span></a> <a href="/login">Sign in</a></nav>
      <form action="/search">
        <label for="q">Search</label> <input id="q" name="q" placeholder="What are you looking for?">
        <button type="submit">Search</button>
      </form>
      ${BANNER}`),
  }),
  "/search": (url) => ({
    html: page(`Results for ${url.searchParams.get("q") ?? ""}`, `
      <h1>2 results for "${url.searchParams.get("q") ?? ""}"</h1>
      <ul>
        <li><a href="/product/2">Running shoe pro</a> <a href="/product/2">Read more</a></li>
        <li><a href="/product/1">Running shoe</a> <a href="/product/1">Read more</a></li>
      </ul>`),
  }),
  "/product/1": () => ({
    html: page("Running shoe", `
      <h1>Running shoe</h1>
      <a href="/basket">Basket <span class="count" data-test="count">0</span></a>
      <label for="size">Size</label>
      <select id="size"><option value="">Choose a size</option><option value="uk7">UK 7</option><option value="uk9">UK 9</option></select>
      <button data-test="add" disabled>Add to basket</button>
      <p id="added" class="hidden">Added to basket</p>
      <script>
        const add = document.querySelector("[data-test=add]")
        document.getElementById("size").addEventListener("change", (e) => { add.disabled = e.target.value === "" })
        add.addEventListener("click", () => {
          setTimeout(() => {
            document.querySelector("[data-test=count]").textContent = "1"
            document.getElementById("added").classList.remove("hidden")
          }, 300)
        })
      </script>`),
  }),
  "/product/2": () => ({ html: page("Running shoe pro", "<h1>Running shoe pro</h1>") }),
  "/broken-link": () => ({ html: page("Broken link", `<a href="/does-not-exist">Old offer</a>`) }),
  "/basket": () => ({
    html: page("Basket", `<h1>Your basket</h1><p>Order number <span id="order">A-1001</span></p>
      <label for="ref">Reference</label> <input id="ref" value="REF-77" readonly>`),
  }),
  "/login": () => ({
    html: page("Sign in", `
      <h1>Sign in</h1>
      <form id="login">
        <label for="email">Email</label> <input id="email" type="email">
        <label for="password">Password</label> <input id="password" type="password">
        <label><input type="checkbox" id="remember"> Remember me</label>
        <button type="submit">Sign in</button>
      </form>
      <p id="error" class="hidden" role="alert">Wrong password</p>
      <script>
        document.getElementById("login").addEventListener("submit", (e) => {
          e.preventDefault()
          if (document.getElementById("password").value === "correct horse") location.href = "/account"
          else document.getElementById("error").classList.remove("hidden")
        })
      </script>`),
  }),
  "/account": () => ({ html: page("Your account", "<h1>Welcome back</h1>") }),
  "/slow": () => ({
    html: page("Slow", `
      <p id="loading">Loading</p>
      <div id="results" class="hidden">Results</div>
      <script>setTimeout(() => { document.getElementById("loading").remove(); document.getElementById("results").classList.remove("hidden") }, 800)</script>`),
  }),
  "/states": () => ({
    html: page("States", `
      <button disabled>Pay now</button>
      <button class="hidden">Secret button</button>
      <button id="under">Covered button</button>
      <div class="promo-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,0.1)"></div>
      <div id="custom" role="button" tabindex="0">Colour</div>`),
  }),
  "/covered-by-banner": () => ({
    html: page("Covered", `
      <button id="buy">Buy now</button>
      <div class="cookie-consent" style="position:fixed;inset:0;background:rgba(0,0,0,0.2)">We use cookies</div>`),
  }),
  "/error": () => ({ status: 500, html: page("Error", "<h1>Something went wrong</h1>") }),
  "/noisy": () => ({
    html: page("Noisy", `<h1>Noisy</h1><script src="/missing.js"></script>
      <script>console.error("tracking failed"); setTimeout(() => { throw new Error("boom") }, 0)</script>`),
  }),
  "/tabs": () => ({ html: page("Tabs", `<a href="/basket" target="_blank">Open basket</a>`) }),
  "/confirm": () => ({
    html: page("Confirm", `<button id="del">Delete</button><p id="done" class="hidden">Deleted</p>
      <script>document.getElementById("del").addEventListener("click", () => { if (confirm("Are you sure?")) document.getElementById("done").classList.remove("hidden") })</script>`),
  }),
  // Fixed positions, so the recorder test can click by coordinates.
  "/recorder": () => ({
    html: page("Recorder", `
      <style>body{margin:0} .at{position:absolute;left:100px;width:200px;height:40px;margin:0;box-sizing:border-box}</style>
      <button class="at" style="top:100px" onclick="document.getElementById('msg').textContent='Added to basket'">Add to basket</button>
      <a class="at" style="top:200px" href="#one">Read more</a>
      <a class="at" style="top:250px" href="#two">Read more</a>
      <label class="at" style="top:320px;left:320px" for="email">Email</label><input class="at" style="top:320px" id="email" type="email">
      <label class="at" style="top:380px;left:320px" for="pw">Password</label><input class="at" style="top:380px" id="pw" type="password">
      <label class="at" style="top:440px"><input type="checkbox" id="remember"> Remember me</label>
      <label class="at" style="top:500px;left:320px" for="size">Size</label><select class="at" style="top:500px" id="size"><option>UK 8</option><option>UK 9</option></select>
      <div id="close-x" role="button" class="at" style="top:100px;left:400px;width:30px;height:30px;background:#ccc" onclick="this.dataset.closed='yes'"></div>
      <p id="msg" class="at" style="top:560px"></p>`),
  }),
  "/headers": () => ({ html: page("Headers", "<p id='h'></p>") }),
  "/redirect": () => ({ status: 302, html: "" }),
}

export interface FixtureSite {
  readonly url: string
  /** Header values the site received, by path, for header tests. */
  readonly received: Map<string, Record<string, string | string[] | undefined>>
  readonly close: () => Promise<void>
}

export const startFixtureSite = async (port = 0): Promise<FixtureSite> => {
  const received = new Map<string, Record<string, string | string[] | undefined>>()
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    received.set(url.pathname, req.headers)
    if (url.pathname === "/redirect") {
      res.writeHead(302, { location: "/basket" })
      res.end()
      return
    }
    const route = ROUTES[url.pathname]
    if (route === undefined) {
      res.writeHead(404, { "content-type": "text/plain" })
      res.end("not found")
      return
    }
    const { status = 200, html } = route(url)
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" })
    res.end(html)
  })
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  const address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${address.port}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
