import { toStandardJsonSchema } from '@valibot/to-json-schema'
import type { StandardJSONSchemaV1, StandardTypedV1 } from './spec.ts'
import type { GenericSchema } from 'valibot'

function isValibotSchema(schema: StandardTypedV1): schema is GenericSchema {
  return schema['~standard'].vendor === 'valibot' && 'async' in schema && schema.async === false
}

export function resolveSchema(schema: StandardTypedV1 | undefined): StandardTypedV1 | undefined {
  if (!schema || !isValibotSchema(schema)) return schema

  const standard = toStandardJsonSchema(schema)['~standard']
  const convert = (method: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) =>
    standard.jsonSchema[method]({
      ...options,
      libraryOptions: {
        ...options.libraryOptions,
        ignoreActions: ['trim'],
      },
    })

  const converted: StandardJSONSchemaV1 = {
    '~standard': {
      ...standard,
      jsonSchema: {
        input: convert('input'),
        output: convert('output'),
      },
    },
  }
  return converted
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
