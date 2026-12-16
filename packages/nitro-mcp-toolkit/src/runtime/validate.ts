import { definitionSchemas } from './definition.ts'
import { configError } from './errors.ts'
import { converterOf, resolveSchema } from './schema.ts'
import type { McpDefinition, McpDefinitionSummary, McpIdentity, McpResource } from './definition.ts'
import type { StandardTypedV1 } from './spec.ts'

const KINDS = { tool: 'Tools', resource: 'Resources', prompt: 'Prompts', event: 'Events' } as const

/** A definition paired with the name and title it will be registered under. */
export interface McpRegistration {
  definition: McpDefinition
  identity: McpIdentity
}

function fail(problems: string[]): never {
  const detail = problems.map((problem) => `  - ${problem}`).join('\n')
  throw configError('mcp.INVALID_DEFINITIONS', `Invalid MCP definitions:\n${detail}`)
}

/** Where a definition came from, for error messages that must be actionable. */
function locate(definition: McpDefinition): string {
  return definition.source ? ` (${definition.source.file})` : ''
}

// ArkType schemas are functions.
function isStandardSchema(value: unknown): value is StandardTypedV1 {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
  const standard: unknown = Reflect.get(value, '~standard')
  return typeof standard === 'object' && standard !== null
}

// The engine converts input schemas on the first `tools/list`, where a throw
// reaches the client as "Internal error" for every tool and is logged nowhere.
function conversionError(schema: StandardTypedV1, field: string): string | undefined {
  const resolved = resolveSchema(schema)
  const converter = resolved && converterOf(resolved)
  if (!converter) return undefined
  try {
    converter[field === 'inputSchema' ? 'input' : 'output']({ target: 'draft-2020-12' })
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>()
  const repeated = new Set<string>()

  for (const value of values) {
    if (seen.has(value)) {
      repeated.add(value)
    }
    seen.add(value)
  }

  return [...repeated]
}

/**
 * The `_meta` a definition advertises, so a client can tell apart what a name
 * alone does not. Absent when there is nothing to say.
 *
 * @internal
 */
export function resolveMeta(
  group: string | undefined,
  tags: string[] | undefined,
  scopes?: string[],
  meta?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!group && !tags?.length && !scopes?.length && !meta) return undefined

  return {
    ...meta,
    ...(group ? { group } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(scopes?.length ? { scopes } : {}),
  }
}

function isResource(definition: McpDefinition): definition is McpResource {
  return definition.kind === 'resource'
}

/**
 * Flatten registrations into what a handler advertises about itself.
 *
 * @internal
 */
export function summarize(registrations: readonly McpRegistration[]): McpDefinitionSummary[] {
  return registrations.map(({ definition, identity }) => ({
    kind: definition.kind,
    name: identity.name,
    ...(identity.title ? { title: identity.title } : {}),
    ...(definition.description ? { description: definition.description } : {}),
    ...(identity.group ? { group: identity.group } : {}),
    ...(definition.tags?.length ? { tags: [...definition.tags] } : {}),
    ...(definition.scopes?.length ? { scopes: [...definition.scopes] } : {}),
    ...(definition.public ? { public: true as const } : {}),
    ...(isResource(definition) ? { uri: definition.uri } : {}),
    ...(definition.source ? { file: definition.source.file } : {}),
  }))
}

/**
 * Check a definition set before it ever serves a request, and pair each
 * definition with the identity it registers under.
 *
 * A clash would otherwise first surface as an HTTP 500 on the first call,
 * with the real cause nowhere in the message the client receives.
 *
 * @internal
 */
export function resolveDefinitions(definitions: readonly McpDefinition[]): McpRegistration[] {
  const problems: string[] = []
  const registrations: McpRegistration[] = []

  for (const definition of definitions) {
    const { name, title } = definition
    const named = typeof name === 'string' && name.trim() !== ''

    for (const [field, schema] of Object.entries(definition[definitionSchemas] ?? {})) {
      if (schema === undefined) continue
      const where =
        `In ${named ? `the ${definition.kind} ${JSON.stringify(name)}` : `a ${definition.kind}`}` +
        `${locate(definition)}, \`${field}\``
      if (!isStandardSchema(schema)) {
        problems.push(
          `${where} is not a Standard Schema.` +
            ' Wrap a raw shape such as `{ text: z.string() }` in `z.object()`.',
        )
        continue
      }
      const reason = conversionError(schema, field)
      if (reason) problems.push(`${where} cannot become JSON Schema: ${reason}`)
    }

    if (!named) {
      problems.push(`A ${definition.kind} was defined without a name${locate(definition)}.`)
      continue
    }

    registrations.push({
      definition,
      identity: { name, title, group: definition.group ?? definition.source?.group },
    })
  }

  for (const [kind, label] of Object.entries(KINDS)) {
    const named = registrations.filter(({ definition }) => definition.kind === kind)

    for (const name of duplicates(named.map(({ identity }) => identity.name))) {
      const where = named
        .filter(({ identity }) => identity.name === name)
        .map(({ definition }) => definition.source?.file)
        .filter((file) => file !== undefined)

      problems.push(
        `${label} must have unique names, but ${JSON.stringify(name)} is used twice` +
          `${where.length > 0 ? ` (${where.join(', ')})` : ''}.`,
      )
    }
  }

  const resources = definitions.filter(isResource)

  for (const uri of duplicates(resources.map((resource) => resource.uri))) {
    problems.push(`Resources must answer distinct URIs, but ${JSON.stringify(uri)} is used twice.`)
  }

  if (problems.length > 0) {
    fail(problems)
  }

  return registrations
}
