module.exports = {
  run: [
    { method: "shell.run", params: { message: "node windows/bridge.js distros" } },
    { method: "json.get", params: { distros: "cache/distros.json" } },
    {
      method: "input",
      params: {
        title: "¿Dónde instalo Immich?",
        description: "Si ya tienes una distribución de Linux en WSL, usarla ahorra espacio. Immich se instala en sus propias carpetas y no cambia la configuración ni los programas que ya haya en ella.",
        confirm: "Continuar",
        form: [{ type: "select", key: "distro", title: "Distribución WSL", items: "{{local.distros.items}}", default: "{{local.distros.default}}" }],
      },
    },
    { method: "shell.run", params: { message: "node windows/bridge.js install", env: { IMMICH_CHOICE_DISTRO: "{{input.distro}}" } } },
  ],
}
