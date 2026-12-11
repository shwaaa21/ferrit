import { describe, expect, it } from "vitest"
import { changedLines, diffLines } from "./diffLines.ts"

const BEFORE = `# Buy
Go to https://shop.example.com
Click the button "Add to bag"
Expect to see "Added"`

describe("diffLines", () => {
  it("shows a changed line as removed then added, keeping the rest", () => {
    expect(diffLines(BEFORE, BEFORE.replace("Add to bag", "Add to basket"))).toEqual([
      { kind: "same", text: "# Buy" },
      { kind: "same", text: "Go to https://shop.example.com" },
      { kind: "removed", text: 'Click the button "Add to bag"' },
      { kind: "added", text: 'Click the button "Add to basket"' },
      { kind: "same", text: 'Expect to see "Added"' },
    ])
  })

  it("shows inserted lines, and ignores a trailing newline", () => {
    const after = BEFORE.replace("Go to https://shop.example.com", "Go to https://shop.example.com\nAccept cookies") + "\n"
    expect(diffLines(BEFORE, after).filter((l) => l.kind !== "same")).toEqual([{ kind: "added", text: "Accept cookies" }])
  })

  it("keeps one line of context around each change", () => {
    expect(changedLines(diffLines(BEFORE, BEFORE.replace("Add to bag", "Add to basket"))).map((l) => l.kind)).toEqual(["same", "removed", "added", "same"])
  })
})
