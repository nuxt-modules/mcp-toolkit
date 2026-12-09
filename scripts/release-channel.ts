import { existsSync, readFileSync } from 'node:fs'

export function releaseChannel(branch: string, preState: unknown): 'latest' {
  if (branch !== 'main') {
    throw new Error('Releases are restricted to main.')
  }
  // `changeset pre exit` leaves `mode: 'exit'` until the next version PR removes the file.
  if (preState !== undefined && !(typeof preState === 'object' && preState !== null && 'mode' in preState && preState.mode === 'exit')) {
    throw new Error('main publishes stable packages only; exit Changesets prerelease mode.')
  }
  return 'latest'
}

if (import.meta.main) {
  const file = new URL('../.changeset/pre.json', import.meta.url)
  const state: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  console.log(`Release channel: ${releaseChannel(process.env.GITHUB_REF_NAME ?? '', state)}`)
}
