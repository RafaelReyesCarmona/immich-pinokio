module.exports = {
  run: [
    // solo mira los discos y las copias que hay; no cambia nada
    { method: "shell.run", params: { message: "node windows/bridge.js photos-scan" } },
    { method: "json.get", params: { fotos: "cache/fotos.json" } },
    {
      method: "input",
      params: {
        title: "¿Dónde quieres guardar las fotos?",
        description: "{{local.fotos.html}}<br><br>Immich pasa a guardar las fotos en la carpeta que elijas. Las de ahora no se borran.",
        confirm: "Cambiar",
        form: [
          {
            type: "select", key: "mode", title: "Qué quieres hacer", default: "copy",
            items: [{ value: "copy", text: "Copiar las fotos a la carpeta nueva y usarla" }, { value: "use", text: "Usar una carpeta que ya tiene las fotos" }],
          },
          { type: "select", key: "to", title: "Carpeta nueva", items: "{{local.fotos.moveTo}}", default: "{{local.fotos.moveTo[0].value}}" },
          { type: "text", key: "other", title: "Otra carpeta", description: "Opcional. Si escribes algo, se usa en lugar de la lista.", placeholder: "E:\\Immich" },
        ],
      },
    },
    {
      method: "shell.run",
      params: {
        message: "node windows/bridge.js photos-move",
        env: { IMMICH_CHOICE_MODE: "{{input.mode}}", IMMICH_CHOICE_TO: "{{input.to}}", IMMICH_CHOICE_TO_OTHER: "{{input.other}}" },
      },
    },
  ],
}
