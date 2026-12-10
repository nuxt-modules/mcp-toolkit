import { existsSync, readFileSync } from 'node:fs'

export function releaseChannel(branch: string, preState: unknown): 'latest' | 'beta' {
  if (branch !== 'main') {
    throw new Error('Releases are restricted to main.')
  }
  if (preState === undefined) return 'latest'
  const mode = typeof preState === 'object' && preState !== null && 'mode' in preState ? preState.mode : undefined
  const tag = typeof preState === 'object' && preState !== null && 'tag' in preState ? preState.tag : undefined
  // `changeset pre exit` leaves `mode: 'exit'` until the next version PR removes the file.
  if (mode === 'exit') return 'latest'
  if (mode === 'pre' && tag === 'beta') return 'beta'
  throw new Error('main publishes stable packages or betas under the beta tag only.')
}

if (import.meta.main) {
  const file = new URL('../.changeset/pre.json', import.meta.url)
  const state: unknown = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  console.log(`Release channel: ${releaseChannel(process.env.GITHUB_REF_NAME ?? '', state)}`)
}
