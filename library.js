module.exports = {
  run: [
    // solo mira cómo está montado Immich en Docker; no cambia nada
    { method: "shell.run", params: { message: "node windows/bridge.js inspect" } },
    { method: "json.get", params: { docker: "cache/docker.json" } },
    {
      method: "input",
      params: {
        title: "¿Importar o empezar de cero?",
        description: "{{local.docker.html}}",
        confirm: "Continuar",
        form: [
          { type: "select", key: "mode", title: "Qué quieres hacer", items: "{{local.docker.items}}", default: "{{local.docker.default}}" },
          { type: "text", key: "folder", title: "Carpeta de fotos, solo para una biblioteca nueva", description: "Debe estar vacía. Si la dejas en blanco, se guardan dentro de WSL.", placeholder: "D:\\Immich" },
        ],
      },
    },
    {
      method: "shell.run",
      params: { message: "node windows/bridge.js library", env: { IMMICH_CHOICE_MODE: "{{input.mode}}", IMMICH_CHOICE_FOLDER: "{{input.folder}}" } },
    },
  ],
}
