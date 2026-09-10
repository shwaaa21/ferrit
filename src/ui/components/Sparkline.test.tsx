import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Sparkline } from "./Sparkline.tsx"

describe("Sparkline", () => {
  it("renders one dot per check with up/down accessible labels", () => {
    const checks = [
      { success: true },
      { success: true },
      { success: false },
    ]
    const html = renderToStaticMarkup(<Sparkline checks={checks} />)
    expect(html).toContain("2 up, 1 down")
  })

  it("renders empty state when there are no checks", () => {
    const html = renderToStaticMarkup(<Sparkline checks={[]} />)
    expect(html).toContain("No checks yet")
  })
})
