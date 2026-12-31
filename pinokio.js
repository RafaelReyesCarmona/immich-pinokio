module.exports = {
  version: "3.7",
  title: "Immich (WSL2, sin Docker)",
  description: "Fotos y vídeos en tu propio PC. Immich oficial ejecutado en WSL2, sin Docker. https://github.com/immich-app/immich",
  icon: "icon.png",
  menu: async (kernel, info) => {
    if (kernel.platform !== "win32") {
      return [{ default: true, icon: "fa-brands fa-windows", text: "Solo para Windows con WSL2", href: "https://learn.microsoft.com/windows/wsl/install" }]
    }
    const busy = [
      ["install.js", "Instalando"],
      ["update.js", "Actualizando"],
      ["library.js", "Preparando la biblioteca"],
      ["uninstall.js", "Quitando los programas"],
      ["backup.js", "Copiando la base de datos"],
      ["fotos-copiar.js", "Copiando las fotos"],
      ["fotos-restaurar.js", "Restaurando las fotos"],
      ["fotos-mover.js", "Cambiando la carpeta de fotos"],
      ["stop.js", "Deteniendo"],
    ].find(([script]) => info.running(script))
    if (busy) return [{ default: true, icon: "fa-solid fa-terminal", text: busy[1], href: busy[0] }]

    if (!info.exists("cache/installed")) {
      return [{ default: true, icon: "fa-solid fa-plug", text: "Instalar", href: "install.js" }]
    }
    const settings = { icon: "fa-solid fa-gear", text: "Configuración", href: "config.js" }
    const uninstall = {
      icon: "fa-solid fa-trash", text: "Quitar programas", href: "uninstall.js",
      confirm: "Se borran los programas de Immich para liberar espacio. Tus fotos y tu base de datos se conservan. ¿Continuar?",
    }
    if (info.running("start.js")) {
      const local = info.local("start.js")
      const terminal = { icon: "fa-solid fa-terminal", text: "Terminal", href: "start.js" }
      const stop = { icon: "fa-solid fa-stop", text: "Detener", href: "stop.js" }
      if (local && local.url) {
        return [{ default: true, icon: "fa-solid fa-images", text: "Abrir Immich", href: local.url }, terminal, stop]
      }
      return [{ ...terminal, default: true }, stop]
    }
    if (!info.exists("cache/library")) {
      return [
        { default: true, icon: "fa-solid fa-images", text: "Importar o empezar de cero", href: "library.js" },
        settings, uninstall,
      ]
    }
    return [
      { default: true, icon: "fa-solid fa-power-off", text: "Iniciar", href: "start.js" },
      { icon: "fa-solid fa-rotate", text: "Actualizar", href: "update.js" },
      { icon: "fa-solid fa-database", text: "Copiar base de datos", href: "backup.js" },
      {
        icon: "fa-solid fa-hard-drive", text: "Fotos y discos",
        menu: [
          { icon: "fa-solid fa-copy", text: "Copiar a otro disco", href: "fotos-copiar.js" },
          { icon: "fa-solid fa-clock-rotate-left", text: "Restaurar una copia", href: "fotos-restaurar.js" },
          { icon: "fa-solid fa-folder-open", text: "Cambiar la carpeta de fotos", href: "fotos-mover.js" },
        ],
      },
      { icon: "fa-solid fa-stopwatch", text: "Medir velocidad", href: "medir.js" },
      { icon: "fa-solid fa-magnifying-glass", text: "Búsqueda al arrancar", href: "preload.js" },
      settings, uninstall,
    ]
  },
}
