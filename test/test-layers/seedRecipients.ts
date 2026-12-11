import { DateTime, Effect } from "effect"
import { DeliveryGroup } from "../../src/domain/DeliveryGroup.ts"
import { DeliveryGroupRepository } from "../../src/application/DeliveryGroupRepository.ts"

/** Gives a monitor these alert recipients: one delivery group holding them, used by the monitor. */
export const seedRecipients = (monitorId: string, emails: ReadonlyArray<string>, teamId = "team-1") =>
  Effect.gen(function*() {
    const repo = yield* DeliveryGroupRepository
    const at = DateTime.makeUnsafe(new Date("2026-02-01T00:00:00Z"))
    const group = yield* repo.create(new DeliveryGroup({
      id: `group-${monitorId}`,
      teamId,
      name: `Recipients of ${monitorId}`,
      destinations: emails.map((address) => ({ kind: "email" as const, address })),
      addToNewMonitors: false,
      createdAt: at,
      updatedAt: at,
    }))
    yield* repo.setMonitorGroups(monitorId, [group.id])
    return group
  })
