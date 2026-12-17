/**
 * Guards the React Server Components boundary.
 *
 * A module marked "use client" turns every export into a *client reference* when it is imported
 * from server code. Components are fine (React renders the reference), but a plain function or
 * constant is not: calling it on the server throws ("Attempted to call X() from the server but X
 * is on the client"), and a constant arrives as an opaque reference (e.g. `.map is not a function`).
 * Both only fail at request time in production, so `tsc` and `next build` don't catch them.
 *
 * This test parses every source file, finds imports of "use client" modules from modules that are
 * not themselves client modules, and fails if anything other than a component (PascalCase) or a
 * type is imported. Put shared helpers and constants in a plain module (e.g. src/shop/lib/).
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");
const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mts"];

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.includes(path.extname(e.name)) && !/\.test\.[mc]?[jt]sx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const parse = (file: string) =>
  ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** True when the file's directive prologue contains "use client". */
function isClientModule(sf: ts.SourceFile): boolean {
  for (const st of sf.statements) {
    if (ts.isExpressionStatement(st) && ts.isStringLiteral(st.expression)) {
      if (st.expression.text === "use client") return true;
      continue;
    }
    break;
  }
  return false;
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => path.join(base, "index" + e))]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

/** A component name: PascalCase, not SCREAMING_CASE. */
const isComponentName = (n: string) => /^[A-Z]/.test(n) && /[a-z]/.test(n);

type Violation = { importer: string; module: string; name: string };

function findViolations(): Violation[] {
  const files = walk(SRC);
  const parsed = new Map(files.map((f) => [f, parse(f)]));
  const client = new Set(files.filter((f) => isClientModule(parsed.get(f)!)));
  const out: Violation[] = [];

  for (const [file, sf] of parsed) {
    if (client.has(file)) continue; // client → client imports are fine
    for (const st of sf.statements) {
      const isImport = ts.isImportDeclaration(st);
      const isReExport = ts.isExportDeclaration(st);
      if (!isImport && !isReExport) continue;
      const specNode = st.moduleSpecifier;
      if (!specNode || !ts.isStringLiteral(specNode)) continue;
      const target = resolveImport(file, specNode.text);
      if (!target || !client.has(target)) continue;
      const rel = (p: string) => path.relative(path.dirname(SRC), p);
      const flag = (name: string) => out.push({ importer: rel(file), module: rel(target), name });

      if (isImport) {
        const clause = st.importClause;
        if (!clause || clause.isTypeOnly) continue;
        if (clause.name && !isComponentName(clause.name.text)) flag(`default as ${clause.name.text}`);
        const nb = clause.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) flag(`* as ${nb.name.text}`);
        if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            if (el.isTypeOnly) continue;
            const imported = (el.propertyName ?? el.name).text;
            if (!isComponentName(imported)) flag(imported);
          }
        }
      } else {
        if (st.isTypeOnly) continue;
        const ec = st.exportClause;
        if (!ec) { flag("*"); continue; }
        if (ts.isNamespaceExport(ec)) { flag(`* as ${ec.name.text}`); continue; }
        for (const el of ec.elements) {
          if (el.isTypeOnly) continue;
          const imported = (el.propertyName ?? el.name).text;
          if (!isComponentName(imported)) flag(imported);
        }
      }
    }
  }
  return out;
}

describe("client/server module boundary", () => {
  it("server code imports only components and types from \"use client\" modules", () => {
    const violations = findViolations().map((v) => `${v.importer} imports ${v.name} from client module ${v.module}`);
    expect(violations, "Move non-component exports out of the \"use client\" module into a plain shared module").toEqual([]);
  });
});
