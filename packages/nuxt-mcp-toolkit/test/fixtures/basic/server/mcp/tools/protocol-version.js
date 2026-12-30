/* global defineMcpTool, MODERN_PROTOCOL_VERSION -- the module auto-imports both */
export default defineMcpTool({
  name: 'protocol_version',
  handler: () => MODERN_PROTOCOL_VERSION,
})
