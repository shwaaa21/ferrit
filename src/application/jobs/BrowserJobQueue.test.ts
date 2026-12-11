import { Effect } from "effect"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { browserJobQueueContract } from "../../../test/test-layers/browserJobQueueContract.ts"

browserJobQueueContract({
  run: (program) => Effect.runPromise(program.pipe(Effect.provide(BrowserJobQueue.layerInMemory))),
  ids: (name) => ({ team: `team-${name}`, monitor: (n) => `m-${name}-${n}`, job: (n) => `j-${name}-${n}` }),
})
