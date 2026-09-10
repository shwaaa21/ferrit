import { Schema } from "effect"

export class Team extends Schema.Class<Team>("Team")({
  id: Schema.String,
  name: Schema.String,
  ownerId: Schema.String,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}
