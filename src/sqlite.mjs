import { createRequire } from 'node:module'

// Loaded this way because a plain import of a missing built-in module ends with an unclear error on older versions.
function load() {
  try { return createRequire(import.meta.url)('node:sqlite') }
  catch {
    console.error(`This project needs Node.js 24 or newer. This is version ${process.versions.node}. Download it from https://nodejs.org`)
    process.exit(1)
  }
}
export const { DatabaseSync, backup } = load()
