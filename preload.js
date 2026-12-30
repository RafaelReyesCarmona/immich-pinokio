module.exports = {
  run: [
    {
      method: "input",
      params: {
        title: "¿Preparar la búsqueda al arrancar?",
        description: "La primera búsqueda tras iniciar Immich responde antes. A cambio, Immich ocupa más memoria mientras está en marcha: unos 200 MB o más, según el modelo.",
        confirm: "Guardar",
        form: [{ type: "select", key: "preload", title: "Preparar la búsqueda", items: [{ value: "yes", text: "Sí, al iniciar Immich" }, { value: "no", text: "No, con la primera búsqueda" }], default: "yes" }],
      },
    },
    { method: "shell.run", params: { message: "node windows/bridge.js preload", env: { IMMICH_CHOICE_PRELOAD: "{{input.preload}}" } } },
  ],
}
