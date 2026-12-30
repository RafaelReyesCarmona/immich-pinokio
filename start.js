module.exports = {
  daemon: true,
  run: [
    {
      method: "shell.run",
      params: {
        message: "node windows/bridge.js start",
        on: [
          { event: "/listo: (http:\\/\\/localhost:[0-9]+)\\s/", done: true },
          // Pinokio corta por defecto al leer "error:", algo normal en los registros de Immich
          { event: "/error:/i", break: false },
          { event: "/errno /i", break: false },
          { event: "/error:.*triton/i", break: false },
        ],
      },
    },
    { method: "local.set", params: { url: "{{input.event && input.event[1]}}" } },
  ],
}
