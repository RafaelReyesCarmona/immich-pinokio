module.exports = {
  // "cmd /c start" lo separa del terminal: al cerrarse, Pinokio cierra también los programas que cuelgan de él
  run: [{ method: "shell.run", params: { message: "cmd /c start \"\" notepad config.env" } }],
}
