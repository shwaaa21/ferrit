import { Schema } from "effect"

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export class User extends Schema.Class<User>("User")({
  id: Schema.String,
  email: Schema.String,
  createdAt: Schema.DateTimeUtc,
}) {}

export const EmailSchema = Schema.String.check(
  Schema.isPattern(emailPattern),
  Schema.isMinLength(1),
  Schema.isMaxLength(320),
)

export const PasswordSchema = Schema.String.check(
  Schema.isMinLength(8),
  Schema.isMaxLength(128),
)
