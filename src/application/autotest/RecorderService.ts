import { Context, DateTime, Duration, Effect, Exit, Layer, Option, Scope } from "effect"
import { isBrowserName, isDevice, type BrowserName, type Device } from "../../domain/autotest/AutoTestSettings.ts"
import { Conflict, NotFound, ValidationError, type NotAuthorized, type RepositoryError, type RunnerError } from "../../domain/errors.ts"
import { isPrivateHost } from "../../domain/SsrfGuard.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { PolicyService } from "../PolicyService.ts"
import { BrowserRunner, type RecordedStep, type RecorderInput, type RecorderSession } from "./BrowserRunner.ts"

// "Record it" (docs/auto-tests.md §6.3): a live browser on the server, shown in
// Ferrit as a stream of screenshots; each click and keystroke becomes a script
// line by accessible name. Recording is deterministic and needs no AI. A
// recording belongs to the person who started it, and closes soon after its
// page stops asking for frames, so an abandoned one can't hold a browser slot
// (and so block scheduled auto tests).

export interface StartRecording {
  readonly startUrl: string
  readonly browser?: string
  readonly device?: string
}

export interface RecordingView {
  readonly id: string
  readonly viewport: { readonly width: number; readonly height: number }
  /** What the last input became. */
  readonly step: RecordedStep
  /** Every line recorded so far, in order. */
  readonly lines: ReadonlyArray<string>
}

export interface RecorderOptions {
  /** Let recordings visit private and loopback addresses (local development only). Default false. */
  readonly allowPrivateNetwork?: boolean
  /**
   * A recording nobody has touched for this long is closed, freeing its
   * browser slot. The open page fetches a frame every second or so, so only an
   * abandoned recording reaches it. Default 2 minutes.
   */
  readonly idleTimeout?: Duration.Input
  /** How long starting waits for a free browser slot. Default 30 seconds. */
  readonly slotWait?: Duration.Input
}

interface Recording {
  readonly id: string
  readonly teamId: string
  readonly userId: string
  readonly scope: Scope.Closeable
  readonly session: RecorderSession
  readonly lines: Array<string>
  lastUsed: DateTime.Utc
}

export class RecorderService extends Context.Service<RecorderService, {
  readonly start: (teamId: string, input: StartRecording, actorUserId: string) => Effect.Effect<RecordingView, ValidationError | Conflict | NotAuthorized | RepositoryError | RunnerError>
  readonly record: (recordingId: string, input: RecorderInput, actorUserId: string) => Effect.Effect<RecordingView, NotFound | ValidationError | RunnerError>
  /** The page as a JPEG. */
  readonly frame: (recordingId: string, actorUserId: string) => Effect.Effect<Option.Option<Uint8Array>, NotFound | RunnerError>
  /** Closes the browser and returns the recorded script. */
  readonly finish: (recordingId: string, actorUserId: string) => Effect.Effect<{ readonly script: string }, NotFound>
}>()("ferrit/RecorderService") {
  static readonly layerWithOptions = (options: RecorderOptions = {}) =>
    Layer.effect(
      RecorderService,
      Effect.gen(function*() {
        const runner = yield* BrowserRunner
        const policy = yield* PolicyService
        const clock = yield* Clock
        const ids = yield* IdGenerator
        const recordings = new Map<string, Recording>()
        const idle = Duration.toMillis(Duration.fromInputUnsafe(options.idleTimeout ?? "2 minutes"))
        const slotWait = Duration.fromInputUnsafe(options.slotWait ?? "30 seconds")

        const close = (recording: Recording) =>
          Effect.gen(function*() {
            recordings.delete(recording.id)
            yield* Scope.close(recording.scope, Exit.void)
          })

        const sweep = Effect.gen(function*() {
          const now = yield* clock.now
          for (const recording of [...recordings.values()]) {
            if (Duration.toMillis(DateTime.distance(recording.lastUsed, now)) > idle) yield* close(recording)
          }
        })

        // Close every recording's browser when the service shuts down, and sweep
        // abandoned ones even when nobody calls.
        yield* Effect.addFinalizer(() => Effect.forEach([...recordings.values()], close, { discard: true }))
        yield* Effect.forkScoped(Effect.forever(Effect.sleep("15 seconds").pipe(Effect.andThen(sweep))))

        /** A recording is only ever used by the person who started it. */
        const find = (recordingId: string, actorUserId: string) =>
          Effect.gen(function*() {
            yield* sweep
            const recording = recordings.get(recordingId)
            if (recording === undefined || recording.userId !== actorUserId) return yield* new NotFound({ resource: "recording", id: recordingId })
            recording.lastUsed = yield* clock.now
            return recording
          })

        const view = (recording: Recording, step: RecordedStep) =>
          Effect.gen(function*() {
            if (step.status === "passed" && step.line !== undefined) recording.lines.push(step.line)
            return { id: recording.id, viewport: yield* recording.session.viewport(), step, lines: [...recording.lines] }
          })

        return RecorderService.of({
          start: Effect.fn("RecorderService.start")(function*(teamId: string, input: StartRecording, actorUserId: string) {
            yield* policy.require(teamId, actorUserId, "write")
            yield* sweep
            let start: URL
            try {
              start = new URL(input.startUrl.trim())
            } catch {
              return yield* new ValidationError({ field: "startUrl", message: "Enter the page to start on, e.g. https://shop.example.com." })
            }
            if (start.protocol !== "https:" && start.protocol !== "http:") return yield* new ValidationError({ field: "startUrl", message: "The start page must use https:// or http://." })
            if (options.allowPrivateNetwork !== true && isPrivateHost(start.hostname)) {
              return yield* new ValidationError({ field: "startUrl", message: "Auto tests can't visit private network addresses." })
            }
            if ([...recordings.values()].some((r) => r.userId === actorUserId)) {
              return yield* new Conflict({ message: "You're already recording. Finish that recording first." })
            }
            const browser: BrowserName = input.browser !== undefined && isBrowserName(input.browser) ? input.browser : "chromium"
            const device: Device = input.device !== undefined && isDevice(input.device) ? input.device : "laptop"
            const scope = yield* Scope.make()
            const session = yield* runner.openRecorder({
              browser,
              device,
              allowedHosts: [start.hostname],
              blockPrivateNetwork: options.allowPrivateNetwork !== true,
              sessionTimeoutMs: 15 * 60_000,
            }).pipe(
              Scope.provide(scope),
              Effect.timeoutOption(slotWait),
              Effect.flatMap((opened) =>
                Option.isSome(opened)
                  ? Effect.succeed(opened.value)
                  : Effect.fail(new Conflict({ message: "All of this server's browsers are busy running auto tests. Try again in a minute." }))
              ),
              Effect.onError(() => Scope.close(scope, Exit.void)),
            )
            const recording: Recording = { id: yield* ids.generate, teamId, userId: actorUserId, scope, session, lines: [], lastUsed: yield* clock.now }
            recordings.set(recording.id, recording)
            const first = yield* session.record({ _tag: "GoTo", url: start.toString() }).pipe(Effect.onError(() => close(recording)))
            return yield* view(recording, first)
          }),
          record: Effect.fn("RecorderService.record")(function*(recordingId: string, input: RecorderInput, actorUserId: string) {
            const recording = yield* find(recordingId, actorUserId)
            if (input._tag === "Type" && (input.text === "" || input.text.length > 1000)) return yield* new ValidationError({ field: "text", message: "Type 1-1000 characters." })
            if (input._tag === "Click" && (!Number.isFinite(input.x) || !Number.isFinite(input.y) || input.x < 0 || input.y < 0)) {
              return yield* new ValidationError({ message: "That isn't a point on the page." })
            }
            return yield* view(recording, yield* recording.session.record(input))
          }),
          frame: Effect.fn("RecorderService.frame")(function*(recordingId: string, actorUserId: string) {
            return yield* (yield* find(recordingId, actorUserId)).session.frame()
          }),
          finish: Effect.fn("RecorderService.finish")(function*(recordingId: string, actorUserId: string) {
            const recording = yield* find(recordingId, actorUserId)
            yield* close(recording)
            return { script: recording.lines.join("\n") }
          }),
        })
      }),
    )
}
