import { and, asc, eq, inArray, notInArray } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { DeliveryGroupRepository } from "../../../application/DeliveryGroupRepository.ts"
import { DeliveryGroup, type Destination } from "../../../domain/DeliveryGroup.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { deliveryGroupDestinations, deliveryGroups, monitorDeliveryGroups } from "./schema.ts"

// Delivery groups, their destinations and which monitors use them (ADR-022), in Postgres.

type GroupRow = typeof deliveryGroups.$inferSelect
type DestinationRow = typeof deliveryGroupDestinations.$inferSelect

const toDestination = (row: DestinationRow): Destination | undefined =>
  row.kind === "email" ? { kind: "email", address: row.address } : undefined

export const DrizzleDeliveryGroupRepositoryLayer = Layer.effect(
  DeliveryGroupRepository,
  Effect.gen(function*() {
    const db = yield* Db

    /** Groups with their destinations, in name order. */
    const withDestinations = (rows: ReadonlyArray<GroupRow>) =>
      rows.length === 0
        ? Effect.succeed([] as ReadonlyArray<DeliveryGroup>)
        : attempt("DeliveryGroupRepository.destinations", () =>
          db.select().from(deliveryGroupDestinations)
            .where(inArray(deliveryGroupDestinations.groupId, rows.map((r) => r.id)))
            .orderBy(asc(deliveryGroupDestinations.createdAt), asc(deliveryGroupDestinations.address))).pipe(
            Effect.map((destinations) =>
              [...rows].sort((a, b) => a.name.localeCompare(b.name)).map((row) =>
                new DeliveryGroup({
                  id: row.id,
                  teamId: row.teamId,
                  name: row.name,
                  destinations: destinations.filter((d) => d.groupId === row.id).flatMap((d) => {
                    const destination = toDestination(d)
                    return destination === undefined ? [] : [destination]
                  }),
                  addToNewMonitors: row.addToNewMonitors,
                  createdAt: fromIso(row.createdAt),
                  updatedAt: fromIso(row.updatedAt),
                })
              )
            ),
          )

    const destinationRows = (group: DeliveryGroup) =>
      group.destinations.map((destination, i) => ({
        // Stable per group and position; destinations are replaced as a whole.
        id: `${group.id}:${i}`,
        groupId: group.id,
        kind: destination.kind,
        address: destination.address,
        createdAt: toIso(group.updatedAt),
      }))

    const save = (operation: string, group: DeliveryGroup, insert: boolean) =>
      attempt(operation, () =>
        db.transaction(async (tx) => {
          const row = {
            teamId: group.teamId,
            name: group.name,
            addToNewMonitors: group.addToNewMonitors,
            updatedAt: toIso(group.updatedAt),
          }
          if (insert) await tx.insert(deliveryGroups).values({ id: group.id, ...row, createdAt: toIso(group.createdAt) })
          else await tx.update(deliveryGroups).set(row).where(eq(deliveryGroups.id, group.id))
          await tx.delete(deliveryGroupDestinations).where(eq(deliveryGroupDestinations.groupId, group.id))
          const destinations = destinationRows(group)
          if (destinations.length > 0) await tx.insert(deliveryGroupDestinations).values(destinations)
        })).pipe(Effect.as(group))

    return DeliveryGroupRepository.of({
      listByTeam: (teamId) =>
        attempt("DeliveryGroupRepository.listByTeam", () => db.select().from(deliveryGroups).where(eq(deliveryGroups.teamId, teamId))).pipe(
          Effect.flatMap(withDestinations),
        ),
      findById: (id) =>
        attempt("DeliveryGroupRepository.findById", () => db.select().from(deliveryGroups).where(eq(deliveryGroups.id, id))).pipe(
          Effect.flatMap(withDestinations),
          Effect.map((groups) => Option.fromNullishOr(groups[0])),
        ),
      create: (group) => save("DeliveryGroupRepository.create", group, true),
      update: (group) => save("DeliveryGroupRepository.update", group, false),
      delete: (id) => attempt("DeliveryGroupRepository.delete", () => db.delete(deliveryGroups).where(eq(deliveryGroups.id, id))).pipe(Effect.asVoid),
      listForMonitor: (monitorId) =>
        attempt("DeliveryGroupRepository.listForMonitor", () =>
          db.select({ group: deliveryGroups }).from(monitorDeliveryGroups)
            .innerJoin(deliveryGroups, eq(deliveryGroups.id, monitorDeliveryGroups.groupId))
            .where(eq(monitorDeliveryGroups.monitorId, monitorId))).pipe(
            Effect.flatMap((rows) => withDestinations(rows.map((r) => r.group))),
          ),
      monitorIdsByGroup: (groupIds) =>
        groupIds.length === 0
          ? Effect.succeed(new Map())
          : attempt("DeliveryGroupRepository.monitorIdsByGroup", () =>
            db.select().from(monitorDeliveryGroups).where(inArray(monitorDeliveryGroups.groupId, [...groupIds]))).pipe(
              Effect.map((rows) => {
                const byGroup = new Map<string, Array<string>>(groupIds.map((id) => [id, []]))
                for (const row of rows) byGroup.get(row.groupId)?.push(row.monitorId)
                return byGroup
              }),
            ),
      setMonitorGroups: (monitorId, groupIds) =>
        attempt("DeliveryGroupRepository.setMonitorGroups", () =>
          db.transaction(async (tx) => {
            await tx.delete(monitorDeliveryGroups).where(eq(monitorDeliveryGroups.monitorId, monitorId))
            if (groupIds.length > 0) {
              await tx.insert(monitorDeliveryGroups).values(groupIds.map((groupId) => ({ monitorId, groupId })))
            }
          })).pipe(Effect.asVoid),
      setGroupMonitors: (groupId, monitorIds) =>
        attempt("DeliveryGroupRepository.setGroupMonitors", () =>
          db.transaction(async (tx) => {
            await tx.delete(monitorDeliveryGroups).where(
              monitorIds.length === 0
                ? eq(monitorDeliveryGroups.groupId, groupId)
                : and(eq(monitorDeliveryGroups.groupId, groupId), notInArray(monitorDeliveryGroups.monitorId, [...monitorIds])),
            )
            if (monitorIds.length > 0) {
              await tx.insert(monitorDeliveryGroups).values(monitorIds.map((monitorId) => ({ monitorId, groupId }))).onConflictDoNothing()
            }
          })).pipe(Effect.asVoid),
    })
  }),
)
