module.exports = {
  run: [
    // solo mira los discos y las copias que hay; no cambia nada
    { method: "shell.run", params: { message: "node windows/bridge.js photos-scan" } },
    { method: "json.get", params: { fotos: "cache/fotos.json" } },
    {
      method: "input",
      params: {
        title: "¿Dónde copio las fotos?",
        description: "{{local.fotos.html}}<br><br>Copia toda la carpeta de fotos y conserva las originales. Si ya hay una copia, solo añade lo nuevo y lo que haya cambiado. Para que incluya una base de datos reciente, pulsa antes <b>Copiar base de datos</b>.",
        confirm: "Copiar",
        form: [
          { type: "select", key: "to", title: "Disco", items: "{{local.fotos.copyTo}}", default: "{{local.fotos.copyTo[0].value}}" },
          { type: "text", key: "other", title: "Otra carpeta", description: "Opcional. Si escribes algo, se usa en lugar de la lista.", placeholder: "E:\\Immich-copia" },
        ],
      },
    },
    {
      method: "shell.run",
      params: {
        message: "node windows/bridge.js photos-copy",
        env: { IMMICH_CHOICE_TO: "{{input.to}}", IMMICH_CHOICE_TO_OTHER: "{{input.other}}" },
      },
    },
  ],
}
