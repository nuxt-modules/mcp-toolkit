import type { H3Event } from 'h3'

/** Who authenticated a request, as the evlog and PostHog observers attribute it. */
export interface McpCaller {
  /** The app's own user ID for a user, the token's `sub` for a service. */
  id: string
  /** `user`: someone signed in to the app. `service`: a service token, an API key or an app token. */
  type: 'user' | 'service'
}

// Keyed by the context, which engines and adapters share by reference.
const callers = new WeakMap<object, McpCaller>()

// A subject shaped like an email address is personal data, never an identifier.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Record who authenticated `event`, or forget it. @internal */
export function setCaller(event: H3Event, caller: McpCaller | undefined): void {
  if (caller && caller.id && !EMAIL.test(caller.id)) callers.set(event.context, caller)
  else callers.delete(event.context)
}

/** @internal */
export function callerOf(event: H3Event): McpCaller | undefined {
  return callers.get(event.context)
}
