import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { ApiError, sendJson } from "./client.ts"
import { toApiError } from "./queries.ts"

// API client for a team's delivery groups (ADR-022): who alerts go to, and
// which monitors use each group.

const enc = encodeURIComponent

export const DeliveryGroupViewSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  emails: Schema.Array(Schema.String),
  addToNewMonitors: Schema.Boolean,
  monitorIds: Schema.Array(Schema.String),
})
export type DeliveryGroupView = typeof DeliveryGroupViewSchema.Type

export interface DeliveryGroupInput {
  readonly name: string
  readonly emails: ReadonlyArray<string>
  readonly addToNewMonitors: boolean
}

const decode = <S extends Schema.Top>(schema: S) => (value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema as never, { onExcessProperty: "ignore" })(value) as S["Type"]

const GroupIds = Schema.Struct({ groupIds: Schema.Array(Schema.String) })

export const fetchDeliveryGroups = async (teamId: string): Promise<ReadonlyArray<DeliveryGroupView>> =>
  decode(Schema.Array(DeliveryGroupViewSchema))(await sendJson("GET", `/api/teams/${enc(teamId)}/delivery-groups`, undefined, "Couldn't load delivery groups"))

export const createDeliveryGroup = async (teamId: string, input: DeliveryGroupInput): Promise<void> => {
  await sendJson("POST", `/api/teams/${enc(teamId)}/delivery-groups`, input, "Couldn't create the group")
}

export const updateDeliveryGroup = async (groupId: string, input: DeliveryGroupInput): Promise<void> => {
  await sendJson("PATCH", `/api/delivery-groups/${enc(groupId)}`, input, "Couldn't save the group")
}

export const deleteDeliveryGroup = async (groupId: string): Promise<void> => {
  await sendJson("DELETE", `/api/delivery-groups/${enc(groupId)}`, undefined, "Couldn't delete the group")
}

export const setDeliveryGroupMonitors = async (groupId: string, monitorIds: ReadonlyArray<string>): Promise<void> => {
  await sendJson("PUT", `/api/delivery-groups/${enc(groupId)}/monitors`, { monitorIds }, "Couldn't save which monitors use the group")
}

export const fetchMonitorGroups = async (monitorId: string): Promise<ReadonlyArray<string>> =>
  decode(GroupIds)(await sendJson("GET", `/api/monitors/${enc(monitorId)}/delivery-groups`, undefined, "Couldn't load the monitor's delivery groups")).groupIds

export const setMonitorGroups = async (monitorId: string, groupIds: ReadonlyArray<string>): Promise<ReadonlyArray<string>> =>
  decode(GroupIds)(await sendJson("PUT", `/api/monitors/${enc(monitorId)}/delivery-groups`, { groupIds }, "Couldn't save the monitor's delivery groups")).groupIds

/** A team's delivery groups, each with the monitors that use it. */
export class DeliveryGroupsQuery extends Query.Service<DeliveryGroupsQuery>()("DeliveryGroups", {
  args: { teamId: Schema.String },
  success: Schema.Array(DeliveryGroupViewSchema),
  error: ApiError,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ teamId }) =>
    Effect.tryPromise({ try: () => fetchDeliveryGroups(teamId), catch: (cause) => toApiError(cause, "Couldn't load delivery groups") })
  )
}

/** The ids of the groups one monitor alerts. */
export class MonitorDeliveryGroupsQuery extends Query.Service<MonitorDeliveryGroupsQuery>()("MonitorDeliveryGroups", {
  args: { monitorId: Schema.String },
  success: Schema.Array(Schema.String),
  error: ApiError,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => fetchMonitorGroups(monitorId), catch: (cause) => toApiError(cause, "Couldn't load the monitor's delivery groups") })
  )
}
