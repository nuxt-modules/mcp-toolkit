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

  it('releases betas from main in prerelease mode with the beta tag', () => {
    assert.equal(releaseChannel('main', { mode: 'pre', tag: 'beta' }), 'beta')
  })

  it('refuses any other prerelease state on main', () => {
    for (const state of [{ mode: 'pre', tag: 'next' }, { mode: 'pre' }, null, {}]) {
      assert.throws(() => releaseChannel('main', state), /stable packages or betas/)
    }
  })

  it('plans the next 1.0 beta for both packages using the checked-in Changesets configuration', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url))
    const packages = await getPackages(root)
    const result = await readConfig(root, packages)
    if (result.errors) throw new Error(result.errors.join('\n'))
    assert.equal(result.config.baseBranch, 'main')

    const state = await readPreState(root)
    assert.equal(releaseChannel('main', state), 'beta')
    const plan = assembleReleasePlan(await readChangesets(root), packages, result.config, state)

    const releases = plan.releases.filter(release => release.type !== 'none')
    assert.deepEqual(releases.map(release => release.name).sort(), ['@nuxtjs/mcp-toolkit', 'nitro-mcp-toolkit'])
    for (const release of releases) {
      assert.match(release.newVersion, /^1\.0\.0-beta\.\d+$/)
    }
  })

  it('refuses releases from other branches and tags', () => {
    for (const branch of ['v1', 'v0', 'v1-02-nitro2', 'fix/example', 'v1.0.0', '']) {
      assert.throws(() => releaseChannel(branch, undefined), /Releases are restricted to main/)
    }
  })
})
