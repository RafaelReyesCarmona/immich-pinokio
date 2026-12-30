module.exports = {
  run: [
    // primero se cierra Immich de forma ordenada, para no cortar la base de datos
    { method: "shell.run", params: { message: "node windows/bridge.js stop" } },
    { method: "script.stop", params: { uri: "start.js" } },
  ],
}
