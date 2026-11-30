import { definePlugin } from 'nitro'
import { events } from '../utils/events.ts'

export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('evlog:drain', ({ event }) => {
    events.push(event)
  })
})
