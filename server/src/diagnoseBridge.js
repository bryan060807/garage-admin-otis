const bridgeClient = require("./lib/bridgeClient");

async function run(options = {}) {
  const client = options.client || bridgeClient;
  const write = options.write || ((value) => console.log(value));
  const result = await client.runBridgeDiagnostics();

  write(JSON.stringify(result, null, 2));
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  run()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error(JSON.stringify({
        ok: false,
        configured: false,
        endpoint: null,
        errorCategory: "diagnostic_failure",
      }));
      process.exitCode = 1;
    });
}

module.exports = { run };