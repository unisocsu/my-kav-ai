const fs = require('fs');
let src = fs.readFileSync('server.js', 'utf8');
function swap(from, to) {
  if (src.split(from).length !== 2) throw new Error('anchor not unique or missing: ' + from);
  src = src.replace(from, () => to);
}
swap("const GX = require('./google-extra.js')", "const BASH = require('./bash-tool.js');\nconst GX = require('./google-extra.js')");
swap("if (personal) decls.push(...PERSONAL_DECLS);", "if (personal) decls.push(...PERSONAL_DECLS);\n  if (personal && BASH.ON) decls.push(BASH.decl);");
swap("} else if (personal && PERSONAL_NAMES.has(c.functionCall.name)) {", "} else if (personal && BASH.ON && c.functionCall.name === 'run_bash') {\n        out = BASH.request(s, args, askConfirm);\n      } else if (personal && PERSONAL_NAMES.has(c.functionCall.name)) {");
swap("    // the model turn is sent back unchanged, so its thought signatures stay attached", "    if (s && s.bashSay) {\n      const text = s.bashSay;\n      s.bashSay = null;\n      return { candidates: [{ content: { role: 'model', parts: [{ text }] } }] };\n    }\n    // the model turn is sent back unchanged, so its thought signatures stay attached");
fs.writeFileSync('server.js', src);
