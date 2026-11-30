import { defineNitroPlugin } from 'nitropack/runtime'
import { events } from '../utils/events'

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('evlog:drain', ({ event }) => {
    events.push(event)
  })
})
