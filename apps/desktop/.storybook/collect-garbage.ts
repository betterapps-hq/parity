import { afterAll } from "vite-plus/test"

/**
 * Every story file draws in a frame of the same page, and each loads the whole app. Chromium leaves the frames that
 * have gone until long after, and the page runs out of memory at 4 GB, so each file clears up after the one before.
 */
afterAll(async () => {
  await globalThis.gc?.({ type: "major", execution: "async" })
})
