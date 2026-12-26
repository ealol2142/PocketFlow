// Run with Node 22+ and jsdom. No real files, TCP sockets or network calls.
const vm = require("node:vm");
// Give every jsdom window an independent instance of the real ES module graph.
if (!vm.SourceTextModule) {
  require("node:child_process").execFileSync(process.execPath, ["--experimental-vm-modules", __filename], {
    stdio: "inherit",
  });
  process.exit(0);
}

require("../tests/web/navigation.cjs");
require("../tests/web/editor.cjs");
require("../tests/web/uploads.cjs");
