import { describe, expect, it } from "vitest"
import { poolConfig } from "./Db.ts"

describe("poolConfig", () => {
  it("connects without TLS when the URL says sslmode=disable", () => {
    expect(poolConfig("postgres://u:p@localhost:5433/ferrit?sslmode=disable")).toEqual({
      connectionString: "postgres://u:p@localhost:5433/ferrit",
      ssl: false,
    })
  })

  it("requires TLS without CA pinning for sslmode=require", () => {
    expect(poolConfig("postgres://u:p@db.example.com/ferrit?sslmode=require")).toEqual({
      connectionString: "postgres://u:p@db.example.com/ferrit",
      ssl: { rejectUnauthorized: false },
    })
  })

  it("defaults to TLS when the URL has no sslmode", () => {
    expect(poolConfig("postgres://u:p@db.example.com/ferrit").ssl).toEqual({ rejectUnauthorized: false })
  })

  it("keeps other query parameters", () => {
    expect(poolConfig("postgres://u:p@h/db?sslmode=disable&application_name=ferrit").connectionString)
      .toBe("postgres://u:p@h/db?application_name=ferrit")
  })
})
