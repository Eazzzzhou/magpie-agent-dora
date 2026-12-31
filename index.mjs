import { createSync, pathsFor } from "./runtime.mjs"
import { reconcile } from "./storage.mjs"
import { syncLibrary } from "./library.mjs"

const instance = Symbol.for("magpie.dora.sync.v1")

export default async function DoraPlugin() {
  if (!globalThis[instance]) {
    const paths = pathsFor()
    const syncModels = createSync(paths, reconcile)
    let warning
    function sync() {
      syncModels()
      // Library assignments are independent of the model connection.
      let message
      try {
        message = syncLibrary(paths)
      } catch {
        message = "Dora SSR: could not sync Library. Check workspace and directory link permissions. Retrying."
      }
      if (message && warning !== message) console.error(message)
      warning = message
    }
    const timer = setInterval(sync, 1500)
    timer.unref()
    globalThis[instance] = timer
    // On disable or uninstall, Magpie restores the control file before stopping the host.
    process.once("exit", sync)
    sync()
  }
  return {}
}
