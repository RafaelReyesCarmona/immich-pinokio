module.exports = {
  run: [
    // solo mira los discos y las copias que hay; no cambia nada
    { method: "shell.run", params: { message: "node windows/bridge.js photos-scan" } },
    { method: "json.get", params: { fotos: "cache/fotos.json" } },
    {
      method: "input",
      params: {
        title: "¿Qué copia restauro?",
        description: "{{local.fotos.html}}<br><br>Copia las fotos al disco que elijas y Immich pasa a guardarlas ahí. No borra la copia ni reemplaza fotos que ya estén en el destino.",
        confirm: "Restaurar",
        form: [
          { type: "select", key: "from", title: "Copia", items: "{{local.fotos.copies}}", default: "{{local.fotos.copies[0].value}}" },
          { type: "text", key: "fromOther", title: "La copia está en otra carpeta", description: "Opcional. Si escribes algo, se usa en lugar de la lista.", placeholder: "E:\\Immich-copia" },
          { type: "select", key: "to", title: "Restaurar en", items: "{{local.fotos.restoreTo}}", default: "{{local.fotos.restoreTo[0].value}}" },
          { type: "text", key: "toOther", title: "Restaurar en otra carpeta", description: "Opcional. Si escribes algo, se usa en lugar de la lista.", placeholder: "D:\\immich\\library" },
        ],
      },
    },
    {
      method: "shell.run",
      params: {
        message: "node windows/bridge.js photos-restore",
        env: {
          IMMICH_CHOICE_FROM: "{{input.from}}", IMMICH_CHOICE_FROM_OTHER: "{{input.fromOther}}",
          IMMICH_CHOICE_TO: "{{input.to}}", IMMICH_CHOICE_TO_OTHER: "{{input.toOther}}",
        },
      },
    },
  ],
}
