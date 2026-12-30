import { defineEventHandler } from 'nuxt/server'
import { events } from '../utils/events'

export default defineEventHandler(() => events)
