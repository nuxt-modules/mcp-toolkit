import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { assembleReleasePlan } from '@changesets/assemble-release-plan'
import { readConfig } from '@changesets/config'
import { readPreState } from '@changesets/pre'
import { readChangesets } from '@changesets/read'
import { getPackages } from '@manypkg/get-packages'
import { releaseChannel } from './release-channel.ts'

describe('release channel', () => {
  it('releases from main without prerelease state', () => {
    assert.equal(releaseChannel('main', undefined), 'latest')
  })

  it('releases from main while an exit from prerelease mode is pending', () => {
    assert.equal(releaseChannel('main', { mode: 'exit', tag: 'beta' }), 'latest')
  })

  it('refuses active prerelease state on main', () => {
    for (const state of [{ mode: 'pre', tag: 'beta' }, null, {}]) {
      assert.throws(() => releaseChannel('main', state), /main publishes stable packages only/)
    }
  })

  it('plans 1.0.0 for both packages using the checked-in Changesets configuration', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url))
    const packages = await getPackages(root)
    const result = await readConfig(root, packages)
    if (result.errors) throw new Error(result.errors.join('\n'))
    assert.equal(result.config.baseBranch, 'main')

    const state = await readPreState(root)
    assert.equal(releaseChannel('main', state), 'latest')
    const plan = assembleReleasePlan(await readChangesets(root), packages, result.config, state)

    const releases = plan.releases.filter(release => release.type !== 'none')
    assert.deepEqual(releases.map(release => release.name).sort(), ['@nuxtjs/mcp-toolkit', 'nitro-mcp-toolkit'])
    for (const release of releases) {
      assert.equal(release.newVersion, '1.0.0')
    }
  })

  it('refuses releases from other branches and tags', () => {
    for (const branch of ['v1', 'v0', 'v1-02-nitro2', 'fix/example', 'v1.0.0', '']) {
      assert.throws(() => releaseChannel(branch, undefined), /Releases are restricted to main/)
    }
  })
})
