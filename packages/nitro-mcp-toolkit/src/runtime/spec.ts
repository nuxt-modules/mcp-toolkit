// MCP specification shapes the toolkit publishes, kept structurally identical
// to h3-mcp 0.2.0's so either engine accepts them unchanged.
import type { H3Event } from 'h3'

/** The Standard Typed interface, from https://standardschema.dev. */
export interface StandardTypedV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardTypedV1.Props<Input, Output>
}
export declare namespace StandardTypedV1 {
  interface Props<Input = unknown, Output = Input> {
    readonly version: 1
    readonly vendor: string
    readonly types?: Types<Input, Output> | undefined
  }
  interface Types<Input = unknown, Output = Input> {
    readonly input: Input
    readonly output: Output
  }
  type InferInput<Schema extends StandardTypedV1> = NonNullable<
    Schema['~standard']['types']
  >['input']
  type InferOutput<Schema extends StandardTypedV1> = NonNullable<
    Schema['~standard']['types']
  >['output']
}

/** The Standard Schema interface, from https://standardschema.dev. */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardSchemaV1.Props<Input, Output>
}
export declare namespace StandardSchemaV1 {
  interface Props<Input = unknown, Output = Input> extends StandardTypedV1.Props<Input, Output> {
    readonly validate: (
      value: unknown,
      options?: StandardSchemaV1.Options | undefined,
    ) => Result<Output> | Promise<Result<Output>>
  }
  type Result<Output> = SuccessResult<Output> | FailureResult
  interface SuccessResult<Output> {
    readonly value: Output
    readonly issues?: undefined
  }
  interface Options {
    readonly libraryOptions?: Record<string, unknown> | undefined
  }
  interface FailureResult {
    readonly issues: ReadonlyArray<Issue>
  }
  interface Issue {
    readonly message: string
    readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined
  }
  interface PathSegment {
    readonly key: PropertyKey
  }
  interface Types<Input = unknown, Output = Input> extends StandardTypedV1.Types<Input, Output> {}
  type InferInput<Schema extends StandardTypedV1> = StandardTypedV1.InferInput<Schema>
  type InferOutput<Schema extends StandardTypedV1> = StandardTypedV1.InferOutput<Schema>
}

/** The Standard JSON Schema interface, from https://standardschema.dev. */
export interface StandardJSONSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': StandardJSONSchemaV1.Props<Input, Output>
}
export declare namespace StandardJSONSchemaV1 {
  interface Props<Input = unknown, Output = Input> extends StandardTypedV1.Props<Input, Output> {
    readonly jsonSchema: StandardJSONSchemaV1.Converter
  }
  interface Converter {
    readonly input: (options: StandardJSONSchemaV1.Options) => Record<string, unknown>
    readonly output: (options: StandardJSONSchemaV1.Options) => Record<string, unknown>
  }
  type Target = 'draft-2020-12' | 'draft-07' | 'openapi-3.0' | ({} & string)
  interface Options {
    readonly target: Target
    readonly libraryOptions?: Record<string, unknown> | undefined
  }
  interface Types<Input = unknown, Output = Input> extends StandardTypedV1.Types<Input, Output> {}
  type InferInput<Schema extends StandardTypedV1> = StandardTypedV1.InferInput<Schema>
  type InferOutput<Schema extends StandardTypedV1> = StandardTypedV1.InferOutput<Schema>
}

type Meta = Record<string, unknown>

export interface Annotations {
  audience?: ('user' | 'assistant')[]
  priority?: number
  lastModified?: string
}

export interface Icon {
  src: string
  mimeType?: string
  sizes?: string[]
  theme?: 'light' | 'dark'
}

export interface TextContent {
  type: 'text'
  text: string
  annotations?: Annotations
  _meta?: Meta
}

export interface ImageContent {
  type: 'image'
  data: string
  mimeType: string
  annotations?: Annotations
  _meta?: Meta
}

export interface AudioContent {
  type: 'audio'
  data: string
  mimeType: string
  annotations?: Annotations
  _meta?: Meta
}

export interface ResourceLink {
  type: 'resource_link'
  uri: string
  name: string
  title?: string
  description?: string
  icons?: Icon[]
  mimeType?: string
  size?: number
  annotations?: Annotations
  _meta?: Meta
}

export interface TextResourceContents {
  uri: string
  mimeType?: string
  text: string
  _meta?: Meta
}

export interface BlobResourceContents {
  uri: string
  mimeType?: string
  blob: string
  _meta?: Meta
}

export type ResourceContents = TextResourceContents | BlobResourceContents

export interface EmbeddedResource {
  type: 'resource'
  resource: ResourceContents
  annotations?: Annotations
  _meta?: Meta
}

export type ContentBlock =
  | TextContent
  | ImageContent
  | AudioContent
  | ResourceLink
  | EmbeddedResource

export interface CallToolResult {
  content: ContentBlock[]
  structuredContent?: unknown
  isError?: boolean
  _meta?: Meta
}

export type CacheScope = 'public' | 'private'

export interface CacheHints {
  ttlMs?: number
  cacheScope?: CacheScope
}

export interface ReadResourceResult {
  contents: ResourceContents[]
  ttlMs?: number
  cacheScope?: CacheScope
  _meta?: Meta
}

export interface PromptMessage {
  role: 'user' | 'assistant'
  content: ContentBlock
}

export interface GetPromptResult {
  description?: string
  messages: PromptMessage[]
  _meta?: Meta
}

export interface ToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface ResourceDescriptor {
  name: string
  title?: string
  description?: string
  icons?: Icon[]
  uri: string
  mimeType?: string
  size?: number
  annotations?: Annotations
  _meta?: Meta
}

export type ResourceTemplateListCallback = (
  event: H3Event,
) => ResourceDescriptor[] | undefined | Promise<ResourceDescriptor[] | undefined>

export interface CompleteResult {
  values: string[]
  total?: number
  hasMore?: boolean
}

export interface CompleteContext {
  argument: { name: string; value: string }
  arguments?: Record<string, string>
}

export type CompleteCallback = (
  ctx: CompleteContext,
  event: H3Event,
) => CompleteResult | Promise<CompleteResult>

export interface PromptArgument {
  name: string
  title?: string
  description?: string
  required?: boolean
  complete?: CompleteCallback
}

export interface Implementation {
  name: string
  version: string
  title?: string
  icons?: Icon[]
  websiteUrl?: string
  description?: string
}

export interface ClientCapabilities {
  roots?: Record<string, unknown>
  sampling?: Record<string, unknown>
  elicitation?: Record<string, unknown>
  extensions?: Record<string, Record<string, unknown>>
  [capability: string]: unknown
}

export interface InputRequest {
  method: string
  params?: Record<string, unknown>
}

/** An input request that also carries, in the type system only, the response it expects. */
export interface InputRequestFor<TResponse> extends InputRequest {
  /** Phantom response marker. Never present at runtime. @internal */
  readonly __mcpResponse?: TResponse
}

export type InputRequestMap = Record<string, InputRequest>

export type InputResponseFor<TRequest> =
  TRequest extends InputRequestFor<infer TResponse> ? TResponse : unknown

/** Every key is optional: a client may answer none, some or all of the requests. */
export type InputResponsesFor<TRequests extends InputRequestMap> = {
  [K in keyof TRequests]?: InputResponseFor<TRequests[K]>
}

export interface InputRequiredResult {
  resultType: 'input_required'
  inputRequests?: InputRequestMap
  requestState?: string
  _meta?: Meta
}

export interface InputRequiredSpec<TRequests extends InputRequestMap = InputRequestMap> {
  inputRequests?: TRequests
  requestState?: string
  _meta?: Meta
}

export type ElicitPrimitiveSchema =
  | {
      type: 'string'
      title?: string
      description?: string
      minLength?: number
      maxLength?: number
      format?: 'email' | 'uri' | 'date' | 'date-time'
      default?: string
    }
  | {
      type: 'string'
      title?: string
      description?: string
      enum: string[]
      enumNames?: string[]
      default?: string
    }
  | {
      type: 'string'
      title?: string
      description?: string
      oneOf: { const: string; title: string }[]
      default?: string
    }
  | {
      type: 'array'
      title?: string
      description?: string
      minItems?: number
      maxItems?: number
      items: { type: 'string'; enum: string[] } | { anyOf: { const: string; title: string }[] }
      default?: string[]
    }
  | {
      type: 'number' | 'integer'
      title?: string
      description?: string
      minimum?: number
      maximum?: number
      default?: number
    }
  | { type: 'boolean'; title?: string; description?: string; default?: boolean }

export type ElicitRequestedSchema = {
  $schema?: string
  type: 'object'
  properties: Record<string, ElicitPrimitiveSchema>
  required?: readonly string[]
}

export type ElicitFormParamsFor<TSchema extends ElicitRequestedSchema> = {
  mode?: 'form'
  /** The message shown to the user describing what is being asked for. */
  message: string
  /** A flat object schema: top-level primitive properties only. */
  requestedSchema: TSchema
}

export type ElicitUrlParams = {
  mode?: 'url'
  message: string
  url: string
}

export type ElicitContent = Record<string, string | number | boolean | string[]>

type Flatten<T> = { [K in keyof T]: T[K] } & {}

type ElicitFieldValue<TSchema> = TSchema extends { type: 'string' }
  ? string
  : TSchema extends { type: 'number' | 'integer' }
    ? number
    : TSchema extends { type: 'boolean' }
      ? boolean
      : TSchema extends { type: 'array' }
        ? string[]
        : never

type ElicitRequiredKeys<TSchema extends ElicitRequestedSchema> = Extract<
  TSchema['required'],
  readonly string[]
>[number] &
  keyof TSchema['properties']

/** The content an accepted form elicitation returns for `TSchema`. */
export type ElicitContentOf<TSchema extends ElicitRequestedSchema> =
  string extends keyof TSchema['properties']
    ? ElicitContent
    : Flatten<
        {
          [K in ElicitRequiredKeys<TSchema>]: ElicitFieldValue<TSchema['properties'][K]>
        } & {
          [
            K in Exclude<keyof TSchema['properties'], ElicitRequiredKeys<TSchema>>
          ]?: ElicitFieldValue<TSchema['properties'][K]>
        }
      >

export interface ElicitResult<TContent = ElicitContent> {
  action: 'accept' | 'decline' | 'cancel'
  content?: TContent
  _meta?: Meta
}

export type ElicitedContentFor<TRequest> =
  InputResponseFor<TRequest> extends ElicitResult<infer TContent>
    ? NonNullable<TContent>
    : ElicitContent
