import { execFileSync } from 'node:child_process'
import { symlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'pathe'

export const packageDir = fileURLToPath(new URL('..', import.meta.url))
export const root = resolve(packageDir, '../..')

export function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

/** The commit `ref` names; refuses anything that is not one. */
export function commitOf(ref: string): string {
  return git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
}

/**
 * Extract `paths` at `revision` into `directory`, link the package there to the
 * installed dependencies, and return the archive.
 */
export function extractRevision(revision: string, paths: string[], directory: string): Buffer {
  // The package's tarball outgrew the 1 MiB default.
  const archive = execFileSync('git', ['archive', revision, ...paths], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  })
  execFileSync('tar', ['-xf', '-', '-C', directory], { input: archive })
  symlinkSync(
    join(packageDir, 'node_modules'),
    join(directory, 'packages/nitro-mcp-toolkit/node_modules'),
    'junction',
  )
  return archive
}
