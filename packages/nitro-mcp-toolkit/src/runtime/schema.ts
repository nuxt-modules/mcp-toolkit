import { toStandardJsonSchema } from '@valibot/to-json-schema'
import { configError, isRecord } from './errors.ts'
import type { StandardJSONSchemaV1, StandardTypedV1 } from './spec.ts'
import type { GenericSchema } from 'valibot'

const SCHEMA_VALUES = new Set([
  'items',
  'additionalItems',
  'contains',
  'additionalProperties',
  'unevaluatedItems',
  'unevaluatedProperties',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
  'contentSchema',
])

const SCHEMA_ARRAYS = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items'])

const SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
  'dependencies',
])

function isTrivialPropertyNames(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value)
  return keys.length === 1 && value.type === 'string'
}

// Drop `$schema` (MCP defaults to Draft 2020-12) and `propertyNames: { type: 'string' }`
// (JSON object keys are always strings), recursing only into schema-bearing keywords so
// user property names and literal data (`default`, `examples`, `const`) stay intact.
function compactJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  let changed = false
  const out: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema' && typeof value === 'string') {
      changed = true
      continue
    }

    let next: unknown = value

    if (Array.isArray(value) && SCHEMA_ARRAYS.has(key)) {
      let arrChanged = false
      const items = value.map((item) => {
        if (!isRecord(item)) return item
        const compacted = compactJsonSchema(item)
        if (compacted !== item) arrChanged = true
        return compacted
      })
      if (arrChanged) next = items
    } else if (isRecord(value)) {
      if (SCHEMA_MAPS.has(key)) {
        let mapChanged = false
        const entries: Record<string, unknown> = {}
        for (const [entryKey, entryValue] of Object.entries(value)) {
          if (isRecord(entryValue)) {
            const compacted = compactJsonSchema(entryValue)
            if (compacted !== entryValue) mapChanged = true
            entries[entryKey] = compacted
          } else {
            entries[entryKey] = entryValue
          }
        }
        if (mapChanged) next = entries
      } else if (SCHEMA_VALUES.has(key)) {
        const compacted = compactJsonSchema(value)
        if (key === 'propertyNames' && isTrivialPropertyNames(compacted)) {
          changed = true
          continue
        }
        if (compacted !== value) next = compacted
      }
    }

    if (next !== value) changed = true
    out[key] = next
  }

  return changed ? out : schema
}

function isValibotSchema(schema: StandardTypedV1): schema is GenericSchema {
  return schema['~standard'].vendor === 'valibot' && 'async' in schema && schema.async === false
}

function wrapValibot(schema: GenericSchema): StandardJSONSchemaV1 {
  const standard = toStandardJsonSchema(schema)['~standard']
  const convert = (method: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) =>
    standard.jsonSchema[method]({
      ...options,
      libraryOptions: {
        ...options.libraryOptions,
        ignoreActions: ['trim'],
      },
    })

  return {
    '~standard': {
      ...standard,
      jsonSchema: {
        input: convert('input'),
        output: convert('output'),
      },
    },
  }
}

// h3-mcp 0.2.0 converts every tool's input schema again on each `tools/list`;
// convert it once per side and target, and keep the schema's own validator.
/** @internal */
export function convertOnce(schema: StandardTypedV1): StandardTypedV1 | StandardJSONSchemaV1 {
  const converter = converterOf(schema)
  if (!converter) return schema
  const converted = new Map<string, Record<string, unknown>>()
  const once = (side: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) => {
    const key = `${side} ${options.target}`
    let json = converted.get(key)
    if (!json) converted.set(key, (json = converter[side](options)))
    return json
  }
  return {
    '~standard': {
      ...schema['~standard'],
      jsonSchema: { input: once('input'), output: once('output') },
    },
  }
}

const resolvedSchemas = new WeakMap<StandardTypedV1, StandardTypedV1>()

// The definition check converts each schema before the first request, so the
// engine has to get the same resolved schema to share that conversion.
export function resolveSchema(schema: StandardTypedV1 | undefined): StandardTypedV1 | undefined {
  if (!schema) return schema
  const known = resolvedSchemas.get(schema)
  if (known) return known

  const resolved: StandardTypedV1 = isValibotSchema(schema) ? wrapValibot(schema) : schema
  const converter = converterOf(resolved)
  if (!converter) return resolved

  const compacted: StandardJSONSchemaV1 = {
    '~standard': {
      ...resolved['~standard'],
      jsonSchema: {
        input: (options: StandardJSONSchemaV1.Options) =>
          compactJsonSchema(converter.input(options)),
        output: (options: StandardJSONSchemaV1.Options) =>
          compactJsonSchema(converter.output(options)),
      },
    },
  }
  const once = convertOnce(compacted)
  resolvedSchemas.set(schema, once)
  return once
}

/** A schema's JSON Schema converter, when its library has one. @internal */
export function converterOf(schema: StandardTypedV1): StandardJSONSchemaV1.Converter | undefined {
  const standard: StandardTypedV1.Props & { jsonSchema?: StandardJSONSchemaV1.Converter } =
    schema['~standard']
  return standard.jsonSchema
}

/**
 * A schema as JSON Schema, for an engine or extension that advertises it
 * itself rather than handing the Standard Schema to h3-mcp.
 *
 * @internal
 */
export function jsonSchema(
  schema: StandardTypedV1,
  side: 'input' | 'output',
): Record<string, unknown> {
  const converter = converterOf(schema)
  if (!converter)
    throw configError(
      'mcp.INVALID_SCHEMA',
      'This schema needs a Standard JSON Schema library (Zod 4, ArkType, Valibot).',
    )
  return compactJsonSchema(converter[side]({ target: 'draft-2020-12' }))
}

type StandardResult = {
  value?: unknown
  issues?: readonly { message: string; path?: readonly (PropertyKey | { key: PropertyKey })[] }[]
}

type Validating = StandardTypedV1 & {
  '~standard': { validate?: (value: unknown) => Promise<StandardResult> | StandardResult }
}

/** @internal */
export async function validate(schema: StandardTypedV1, value: unknown): Promise<StandardResult> {
  const run = (schema as Validating)['~standard'].validate
  return run ? await run(value) : { value }
}

/** @internal */
export function describeIssues(issues: NonNullable<StandardResult['issues']>): string {
  return issues
    .map((issue) => {
      const path = issue.path
        ?.map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    })
    .join(', ')
}
