import { attachNotify } from './context.ts'
import { buildDefinition, definitionSchemas } from './definition.ts'
import { McpError, SEP_3415_ERROR_CODES } from './errors.ts'
import { describeIssues, resolveSchema, validate } from './schema.ts'
import { requireAccount, requireScopes } from './scopes.ts'
import { resolveMeta } from './validate.ts'
import type { StandardTypedV1 } from './spec.ts'
import type { H3Event } from 'h3'
import type { McpEvent } from './context.ts'
import type {
  McpEventCheckResult,
  McpEventOccurrence,
  McpEventPosition,
  McpEventRevocation,
  McpEventSubscriber,
  McpEventType,
} from './definition.ts'

type Schema = StandardTypedV1
type Awaitable<T> = T | Promise<T>

const DEFAULT_POLL_INTERVAL_MS = 30_000

/** @internal Marks whether `pollIntervalMs` was explicitly set on `defineMcpEvent()`. */
export const explicitPollInterval: unique symbol = Symbol(
  'nitro-mcp-toolkit.explicit-poll-interval',
)

/** @experimental MCP Events (SEP-3415) is a Beta extension. */
export interface McpEventDefinition<Input extends Schema | undefined, Payload extends Schema> {
  /** Event type name, such as `ticket.updated`. Always explicit. */
  name: string
  title?: string
  description?: string
  group?: string
  tags?: string[]
  /** OAuth scopes the access token must all carry to subscribe. */
  scopes?: string[]
  /**
   * Subscribable and pollable without a token on an endpoint with `anonymous: true`.
   * Every other event there asks the caller to sign in. Cannot be combined with `scopes`:
   * read `event.context.oauth` in `authorize` or `check` to do more for a signed-in caller.
   */
  public?: boolean
  _meta?: Record<string, unknown>
  /** Subscription arguments, validated before `authorize` and `check`. */
  inputSchema?: Input
  /** What each occurrence's `data` looks like. Every occurrence is checked against it. */
  payloadSchema: Payload
  /** Refuse a subscription with `Forbidden`, for example when the caller cannot see the queue. */
  authorize?: (
    args: Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined,
    event: McpEvent,
  ) => Awaitable<boolean>
  /**
   * Read what happened since `position.cursor`, which serves `events/poll`.
   * With a `null` cursor, return the position to start from; any events
   * returned are dropped. Leave it out for an event type the application only
   * `emit`s, which is then delivered by webhook alone.
   */
  check?: (
    args: Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined,
    position: McpEventPosition,
    event: McpEvent,
  ) => Awaitable<McpEventCheckResult<StandardTypedV1.InferInput<Payload>>>
  /**
   * Whether a webhook subscription with these arguments receives an emitted
   * occurrence. Without it, every subscription to the event type does.
   */
  match?: (
    args: Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined,
    occurrence: McpEventOccurrence<StandardTypedV1.InferInput<Payload>>,
    subscriber: McpEventSubscriber<
      Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined
    >,
  ) => Awaitable<boolean>
  /**
   * The `data` one webhook subscriber receives, run as each delivery is
   * prepared, also for a replay. Return `null` to skip the delivery, for
   * example when the subscriber may no longer read the record, or a copy
   * without the fields it may not read. Checked against `payloadSchema`.
   * Without it, every subscriber receives the emitted `data`.
   */
  payload?: (
    occurrence: McpEventOccurrence<StandardTypedV1.InferInput<Payload>>,
    subscriber: McpEventSubscriber<
      Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined
    >,
  ) => Awaitable<StandardTypedV1.InferInput<Payload> | null>
  /**
   * Recommended delay before a client polls again, in milliseconds.
   * Pass a function to vary the delay per caller or subscription arguments
   * (for example, faster polling for paid plans).
   * @default 30000
   */
  pollIntervalMs?:
    | number
    | ((
        args: Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined,
        event: McpEvent,
      ) => Awaitable<number>)
}

/**
 * Define an MCP event type (SEP-3415): something clients subscribe to and
 * receive when it happens. Call `emit` when it happens in the application, and
 * webhook subscribers whose arguments `match` receive it. Give it a `check`
 * as well to serve `events/poll` from a log the application can read back.
 *
 * @experimental MCP Events is a Beta extension; this API may change in any release.
 *
 * @example
 * ```ts
 * export default defineMcpEvent({
 *   name: 'deploy.finished',
 *   inputSchema: z.object({ project: z.string() }),
 *   payloadSchema: z.object({ project: z.string(), status: z.string() }),
 *   match: ({ project }, occurrence) => occurrence.data.project === project,
 * })
 *
 * // Where the application learns of it:
 * await deployFinished.emit({ eventId: deploy.id, data: { project, status: 'ready' } })
 * ```
 */
export function defineMcpEvent<
  Payload extends Schema,
  Input extends Schema | undefined = undefined,
>(
  definition: McpEventDefinition<Input, Payload>,
): McpEventType<
  StandardTypedV1.InferInput<Payload>,
  Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined
> {
  const {
    name,
    title,
    description,
    group,
    tags,
    scopes,
    public: isPublic,
    _meta,
    authorize,
    check,
    match,
    payload,
  } = definition
  const { payloadSchema } = definition
  type Args = Input extends Schema ? StandardTypedV1.InferOutput<Input> : undefined
  // One per endpoint serving this event type with webhook delivery.
  const listeners = new Set<(occurrences: McpEventOccurrence[]) => Promise<void>>()
  const revokers = new Set<(revoked: McpEventRevocation) => Promise<void>>()

  return {
    kind: 'event',
    name,
    title,
    description,
    group,
    tags,
    scopes,
    ...(isPublic ? { public: true } : {}),
    _meta,
    [definitionSchemas]: { inputSchema: definition.inputSchema, payloadSchema },
    async emit(occurrences) {
      const list = Array.isArray(occurrences) ? occurrences : [occurrences]
      for (const occurrence of list) {
        if (typeof occurrence.eventId !== 'string' || occurrence.eventId === '')
          throw new TypeError(`Every occurrence of ${JSON.stringify(name)} needs an eventId.`)
        const { issues } = await validate(payloadSchema, occurrence.data)
        if (issues)
          throw new TypeError(
            `An occurrence of ${JSON.stringify(name)} does not match its payloadSchema: ${describeIssues(issues)}.`,
          )
      }
      await Promise.all([...listeners].map((listener) => listener(list)))
    },
    async terminate(revoked) {
      await Promise.all([...revokers].map((revoker) => revoker(revoked)))
    },
    [buildDefinition](identity, into, notify) {
      // The events core has validated `args` against `inputSchema`.
      async function allow(args: Args, event: H3Event) {
        requireAccount(event, isPublic, 'event', identity.name)
        requireScopes(event, scopes, 'event', identity.name)
        const mcpEvent = attachNotify(event, notify)
        if (authorize && !(await authorize(args, mcpEvent)))
          throw new McpError({
            code: SEP_3415_ERROR_CODES.Forbidden,
            status: 403,
            message: `Not permitted to subscribe to ${JSON.stringify(identity.name)} with these arguments.`,
          })
        return mcpEvent
      }

      const catalogPollIntervalMs =
        typeof definition.pollIntervalMs === 'function'
          ? (args: unknown, event: H3Event) =>
              (definition.pollIntervalMs as (args: Args, event: McpEvent) => Awaitable<number>)(
                args as Args,
                attachNotify(event, notify),
              )
          : (definition.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)

      const catalogEvent = {
        name: identity.name,
        title: identity.title,
        description,
        inputSchema: resolveSchema(definition.inputSchema),
        payloadSchema: resolveSchema(payloadSchema)!,
        pollIntervalMs: catalogPollIntervalMs,
        ...(definition.pollIntervalMs !== undefined ? { [explicitPollInterval]: true } : {}),
        _meta: resolveMeta(identity.group, tags, scopes, _meta),
        async authorize(args: Args, event: H3Event) {
          await allow(args, event)
        },
        ...(check
          ? {
              async poll(args: Args, position: McpEventPosition, event: H3Event) {
                return check(args, position, await allow(args, event))
              },
            }
          : {}),
        ...(match ? { match } : {}),
        ...(payload ? { payload } : {}),
        onEmit: (listener: (occurrences: McpEventOccurrence[]) => Promise<void>) =>
          void listeners.add(listener),
        onTerminate: (revoker: (revoked: McpEventRevocation) => Promise<void>) =>
          void revokers.add(revoker),
      }
      into.events.push(catalogEvent)
    },
  }
}
