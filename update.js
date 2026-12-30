module.exports = {
  run: [
    { method: "shell.run", params: { message: ["git pull --ff-only", "node windows/bridge.js update"] } },
  ],
}
