/// <reference path="./virtual.d.ts" />

export { createMcpHandler } from './handler.ts'
export { defineMcpEngine } from './engine.ts'
export type { McpEngine, McpEngineHandler, McpEngineSpec, McpEngineSupport } from './engine.ts'
export { defineMcpServer } from './server.ts'
export type { McpServerConfig } from './server.ts'
export { defineMcpAuth } from './auth.ts'
export { mcpRefusal } from './refusal.ts'
export type {
  McpRefusal,
  McpRefusalBody,
  McpRefusalHook,
  McpRefusalOptions,
  McpRefusalOverride,
} from './refusal.ts'
export type {
  McpAuthCredentials,
  McpAuthOptions,
  McpAuthResult,
  McpAuthScheme,
  McpEngineAuthOptions,
} from './auth.ts'
export {
  createMcpOAuth,
  authorizationServerMetadataUrl,
  protectedResourceMetadataUrl,
} from './oauth.ts'
export { defineMcpExtensions, defineMcpPlugins } from './plugins.ts'
export {
  defineMcpExtension,
  hasClientExtension,
  isMcpExtension,
  requireClientExtension,
} from './extension.ts'
export type {
  McpExtension,
  McpExtensionMethod,
  McpExtensionResult,
  McpExtensionSpec,
} from './extension.ts'
export { TASKS_EXTENSION, canCreateTask, mcpTask, mcpTasks } from './tasks.ts'
export type {
  McpTask,
  McpTaskController,
  McpTaskSpec,
  McpTaskStatus,
  McpTasksOptions,
} from './tasks.ts'
export { SKILLS_EXTENSION } from './skills.ts'
export type { McpSkill, McpSkills } from './skills.ts'
export { defineMcpPrompt } from './prompt.ts'
export { MODERN_PROTOCOL_VERSION } from './protocol.ts'
export { defineMcpResource } from './resource.ts'
export { audioResult, imageResult, toolResult } from './results.ts'
export { defineMcpTool } from './tool.ts'
export { defineMcpEvent } from './event.ts'
export type { McpEventDefinition } from './event.ts'
export { createMcpEventLog } from './event-log.ts'
export type { McpEventLog, McpEventLogOptions } from './event-log.ts'
export { EVENTS_EXTENSION } from './events.ts'
export type { McpEventsOptions, McpPollOptions, McpStreamOptions } from './events.ts'
export { mcpEventsRetryHandler } from './webhook.ts'
export type {
  McpEventDelivery,
  McpEventDeliveryFailure,
  McpEventsRetryHandlerOptions,
  McpEventsRetryResult,
  McpEventsStorage,
  McpEventSubscriptionStore,
  McpWebhookOptions,
  McpWebhookStoragePreset,
  McpWebhookSubscription,
} from './webhook.ts'
export { defineMcpObserver } from './observe.ts'
export { mcpHooksObserver } from './hooks.ts'
export type { McpHooks } from './hooks.ts'
export type {
  McpAuthDecision,
  McpFeedback,
  McpFeedbackReport,
  McpMessage,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
  McpOperationOutcome,
  McpRequestEnd,
  McpRequestInfo,
  McpScope,
} from './observe.ts'
export {
  canRequestInput,
  defineRequestState,
  getElicitedContent,
  getInputResponses,
  getMissingInputs,
  getSupportedInputs,
  inputRequired,
  mcpElicit,
  mcpElicitUrl,
} from './input.ts'

export type { McpEvent, McpLogLevel, McpNotifier, McpRequestContext } from './context.ts'
export type {
  McpEra,
  McpFeedbackFeature,
  McpFeedbackServer,
  McpHandler,
  McpHandlerOptions,
  McpHandlerSetup,
  McpLimitsOptions,
  McpOriginOptions,
  McpServerInfo,
  McpSessionOptions,
} from './handler.ts'
export type { McpIntentOptions, McpModel, McpModelOptions } from './intent.ts'
export type { McpExtensionPlugin } from './plugins.ts'
export type { McpTracer, McpTracingOptions } from './tracing.ts'
export type {
  McpAuthFailure,
  McpOAuth,
  McpOAuthClaims,
  McpOAuthJwtOptions,
  McpMetadataEvent,
  McpOAuthOptions,
  McpOAuthServiceToken,
  McpOAuthApiKeys,
  McpApiKeyClaims,
  McpOAuthSetup,
  McpProtectedResourceMetadata,
} from './oauth.ts'
export type {
  McpPromptDefinition,
  McpPromptDefinitionWithArguments,
  McpPromptDefinitionWithoutInput,
  McpPromptReturn,
} from './prompt.ts'
export type {
  McpCacheHints,
  McpResourceDefinition,
  McpResourceReturn,
  McpResourceTemplateDefinition,
} from './resource.ts'
export type {
  McpCatalog,
  McpCatalogEvent,
  McpCatalogPrompt,
  McpCatalogResource,
  McpCatalogResourceTemplate,
  McpCatalogTool,
  McpDefinition,
  McpDefinitionSource,
  McpDefinitionSummary,
  McpEventCheckResult,
  McpEventOccurrence,
  McpEventPosition,
  McpEventRevocation,
  McpEventSubscriber,
  McpEventType,
  McpIdentity,
  McpPrompt,
  McpResource,
  McpTool,
} from './definition.ts'
export type { McpToolResult, McpToolValue } from './results.ts'
export type {
  McpToolCall,
  McpToolDefinition,
  McpToolDefinitionWithoutInput,
  McpToolReturn,
} from './tool.ts'

export type {
  CallToolResult,
  ContentBlock,
  EmbeddedResource,
  GetPromptResult,
  Icon,
  InputRequiredResult,
  ReadResourceResult,
  ResourceLink,
  StandardTypedV1,
  ToolAnnotations,
} from './spec.ts'
export type { McpCaller } from './caller.ts'
