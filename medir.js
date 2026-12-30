module.exports = {
  run: [
    // ventana propia: pide la contraseña de Immich, y Pinokio puede mostrar en su pestaña lo que se escribe en su terminal
    { method: "shell.run", params: { message: "cmd /c start \"Medir la velocidad de Immich\" cmd /k node windows/bridge.js measure" } },
  ],
}
