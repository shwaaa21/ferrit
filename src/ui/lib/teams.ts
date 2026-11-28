import { Schema } from "effect"

export const TeamOptionSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
})

export interface TeamOption {
  readonly id: string
  readonly name: string
}
