import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const sourceDir = path.resolve(process.cwd(), 'src');
const scriptDir = path.resolve(process.cwd(), 'scripts');
const files = fs.readdirSync(sourceDir)
  .filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map(name => path.join(sourceDir, name))
  .concat(fs.existsSync(path.join(scriptDir, 'recorders.ts')) ? [path.join(scriptDir, 'recorders.ts')] : [])
  .sort();

if (!files.length) throw new Error(`Nenhum arquivo TypeScript encontrado em ${sourceDir}`);
let errors = 0;
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const result = ts.transpileModule(source, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      sourceMap: false,
      inlineSources: false,
    },
  });
  const diagnostics = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
  if (diagnostics.length) {
    errors += diagnostics.length;
    for (const diagnostic of diagnostics) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
      const line = diagnostic.file && diagnostic.start !== undefined
        ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1 : 0;
      console.error(`${path.basename(file)}${line ? `:${line}` : ''}: ${message}`);
    }
    continue;
  }
  fs.writeFileSync(file.replace(/\.ts$/, '.js'), result.outputText, { mode: 0o600 });
}
if (errors) process.exitCode = 1;
else console.log(`Compilados ${files.length} arquivos TypeScript para ES2022/ESNext.`);
