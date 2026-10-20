import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
const roots = ['mobile/src', 'components', 'app'];
const props = new Set(['title','label','description','placeholder','accessibilityLabel','accessibilityHint','alt','aria-label','busyLabel','emptyLabel']);
const inventory = [];
function files(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path.join(dir, entry.name)] : []); }
for (const file of roots.flatMap(files)) {
  const source = ts.createSourceFile(file, fs.readFileSync(file,'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function add(node, text, kind) {
    text = text.replace(/\s+/g,' ').trim();
    if (!text || !/\p{L}/u.test(text)) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    inventory.push({ file, line, kind, text });
  }
  function visit(node) {
    if (ts.isJsxText(node)) add(node,node.text,'jsx');
    if (ts.isJsxAttribute(node) && props.has(node.name.getText(source)) && node.initializer && ts.isStringLiteral(node.initializer)) add(node,node.initializer.text,node.name.getText(source));
    if (ts.isStringLiteral(node) && ts.isConditionalExpression(node.parent)) add(node,node.text,'conditional');
    ts.forEachChild(node,visit);
  }
  visit(source);
}
const output = 'docs/mobile/evidence/2026-10-10-native-language/ui-inventory.json';
fs.mkdirSync(path.dirname(output),{recursive:true});
fs.writeFileSync(output,JSON.stringify(inventory,null,2)+'\n');
console.log(JSON.stringify({ output, occurrences: inventory.length, files: new Set(inventory.map(item=>item.file)).size, uniqueTexts: new Set(inventory.map(item=>item.text)).size }));
