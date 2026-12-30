import { defineEventHandler } from 'nuxt/server'
import { mcp } from '@nuxtjs/mcp-toolkit/servers'

export default defineEventHandler(() => mcp.definitions)
