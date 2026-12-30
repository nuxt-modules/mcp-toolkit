import { defineHandler } from 'h3'
import { events } from '../utils/events.ts'

export default defineHandler(() => events)
