const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
function load(relativePath) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  new Function("module", "exports", code)(module, module.exports);
  return module.exports;
}
const { parseAppearance, DEFAULT_APPEARANCE, isPerformanceMode, togglePerformanceMode } = load("lib/ui/appearance.ts");
test("appearance defaults enable all visual effects", () => {
  assert.deepEqual(parseAppearance(null), DEFAULT_APPEARANCE);
  assert.deepEqual(parseAppearance("invalid"), DEFAULT_APPEARANCE);
  assert.deepEqual(parseAppearance("null"), DEFAULT_APPEARANCE);
});
test("appearance preferences preserve independent valid switches", () => {
  assert.deepEqual(parseAppearance('{"blur":false,"animations":true,"effects":false}'), {blur:false,animations:true,effects:false});
  assert.deepEqual(parseAppearance('{"blur":"false","effects":false}'), {blur:true,animations:true,effects:false});
});
test("performance mode disables every optional effect and restores defaults", () => {
  const disabled = togglePerformanceMode({blur:true,animations:false,effects:true});
  assert.equal(isPerformanceMode(disabled), true);
  assert.deepEqual(togglePerformanceMode(disabled), DEFAULT_APPEARANCE);
});
test("internal memory citation markup is hidden from assistant display only", () => {
  const { formatAgentDisplay } = load("lib/ui/agent-display.ts");
  assert.equal(formatAgentDisplay("Hello\n<oai-mem-citation>metadata\n</oai-mem-citation>"), "Hello");
  assert.equal(formatAgentDisplay("Ordinary text"), "Ordinary text");
});
