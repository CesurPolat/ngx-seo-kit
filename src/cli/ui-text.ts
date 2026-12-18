import { createHash } from 'node:crypto';
import { defaultTreeAdapter, parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import ts from 'typescript';

export interface UiText {
  key: string;
  text: string;
  file: string;
  line: number;
}

export interface BoundKey {
  key: string;
  provider: 'ngx-translate' | 'transloco';
}

export interface ComponentBoundResult {
  keys: BoundKey[];
  uiText: UiText[];
  templateUrl?: string;
}

const ignoredTags = new Set([
  'script', 'style', 'title', 'head', 'template', 'noscript',
  'code', 'pre', 'kbd', 'samp', 'svg', 'math',
]);
const translationAttributes = new Set([
  'i18n', 'translate', '[translate]', 'bind-translate',
  'transloco', '[transloco]', 'bind-transloco', 'ngnonbindable',
]);

function ignored(node: DefaultTreeAdapterTypes.Element) {
  return ignoredTags.has(node.tagName) || node.attrs.some(({ name, value }) =>
    translationAttributes.has(name) || name === 'hidden'
      || (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(value)),
  );
}

function extractNodeTexts(raw: string): Array<{ text: string; offset: number }> {
  const results: Array<{ text: string; offset: number }> = [];
  const leafControlFlow = /@(?:case\s*\([^)]*\)|default|if\s*\([^)]*\)|else(?:\s+if\s*\([^)]*\))?|empty)\s*\{([^{}]*(?:\{\{[^{}]*\}\}[^{}]*)*)\}/g;
  let matchedControlFlow = false;
  for (const match of raw.matchAll(leafControlFlow)) {
    matchedControlFlow = true;
    const body = match[1]!;
    if (/\|\s*(?:translate|transloco)\b/.test(body)) continue;
    const text = body.replace(/\s+/g, ' ').trim();
    const withoutInterp = text.replace(/\{\{[\s\S]*?\}\}/g, '').trim();
    if (!/\p{L}/u.test(withoutInterp) || /^@/.test(withoutInterp)) continue;
    const bodyOffset = (match.index ?? 0) + match[0].indexOf(body);
    const leading = body.match(/^\s*/)?.[0]?.length ?? 0;
    results.push({ text, offset: bodyOffset + leading });
  }
  if (matchedControlFlow) return results;

  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || /^@(?:if|else|for|empty|switch|case|default|defer|placeholder|loading|error|let)\b/.test(text)) {
    return results;
  }
  if (/\|\s*(?:translate|transloco)\b/.test(text)) return results;
  const withoutInterp = text.replace(/\{\{[\s\S]*?\}\}/g, '');
  if (/[{}]/.test(withoutInterp) || !/\p{L}/u.test(withoutInterp)) return results;
  const leading = raw.match(/^\s*/)?.[0]?.length ?? 0;
  results.push({ text, offset: leading });
  return results;
}

function templateText(html: string, file: string, lineOffset: number): UiText[] {
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  const prefix = file.replace(/\.(html|ts)$/i, '').replace(/[^\w.-]+/g, '.');
  const messages: UiText[] = [];

  function visit(node: DefaultTreeAdapterTypes.ChildNode, context: string[]) {
    if (defaultTreeAdapter.isElementNode(node)) {
      if (ignored(node)) return;
      const id = node.attrs.find(attribute => attribute.name === 'id')?.value;
      const path = [...context, id ? node.tagName + '#' + id : node.tagName];
      node.childNodes.forEach(child => visit(child, path));
      return;
    }
    if (!context.length || !defaultTreeAdapter.isTextNode(node) || !node.sourceCodeLocation) return;
    for (const entry of extractNodeTexts(node.value)) {
      const fingerprint = createHash('sha256').update(JSON.stringify([file, context, entry.text])).digest('hex').slice(0, 12);
      const line = lineOffset + node.sourceCodeLocation.startLine + (node.value.slice(0, entry.offset).match(/\n/g)?.length ?? 0);
      messages.push({ key: 'ui.' + prefix + '.' + fingerprint, text: entry.text, file, line });
    }
  }

  fragment.childNodes.forEach(child => visit(child, []));
  return messages;
}

interface TemplateBinding {
  kind: 'key' | 'ui-text';
  prop: string;
  field?: string;
  provider?: 'ngx-translate' | 'transloco';
}

function extractScopedLoops(html: string): Array<{ alias: string; prop: string; body: string }> {
  const scopes: Array<{ alias: string; prop: string; body: string }> = [];
  const forHeader = /@for\s*\(\s*([A-Za-z_$][\w$]*)\s+of\s+([A-Za-z_$][\w$]*)\b[^)]*\)\s*\{/g;
  for (const match of html.matchAll(forHeader)) {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let pos = start;
    while (pos < html.length && depth > 0) {
      if (html[pos] === '{') depth++;
      else if (html[pos] === '}') depth--;
      pos++;
    }
    scopes.push({ alias: match[1]!, prop: match[2]!, body: html.slice(start, Math.max(start, pos - 1)) });
  }
  return scopes;
}

function findTemplateBindings(html: string): TemplateBinding[] {
  const clean = html.replace(/<!--[\s\S]*?-->/g, '');
  const ngForLoops = new Map<string, string>();
  for (const [, alias, source] of clean.matchAll(/\*ngFor\s*=\s*["'][^"']*\blet\s+([A-Za-z_$][\w$]*)\s+of\s+([A-Za-z_$][\w$]*)\b/g)) {
    ngForLoops.set(alias!, source!);
  }

  const seen = new Set<string>();
  const bindings: TemplateBinding[] = [];
  const push = (binding: TemplateBinding) => {
    const id = `${binding.kind}:${binding.provider ?? ''}:${binding.prop}:${binding.field ?? ''}`;
    if (seen.has(id)) return;
    seen.add(id);
    bindings.push(binding);
  };

  const scanInterpolations = (snippet: string, loops: Map<string, string>, allowPlainTopLevel: boolean) => {
    for (const [, rawExpr] of snippet.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      const expr = rawExpr!.trim();
      const piped = expr.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\|\s*(translate|transloco)\b/);
      if (piped) {
        const target = piped[1]!;
        const provider = piped[2] === 'transloco' ? 'transloco' : 'ngx-translate';
        const parts = target.split('.');
        if (parts.length === 2 && loops.has(parts[0]!)) {
          push({ kind: 'key', prop: loops.get(parts[0]!)!, field: parts[1]!, provider });
        } else if (parts.length === 1 && (loops.has(parts[0]!) || allowPlainTopLevel)) {
          push({ kind: 'key', prop: loops.get(parts[0]!) ?? parts[0]!, provider });
        }
        continue;
      }
      const plain = expr.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)$/);
      if (plain) {
        const parts = plain[1]!.split('.');
        if (parts.length === 2 && loops.has(parts[0]!)) {
          push({ kind: 'ui-text', prop: loops.get(parts[0]!)!, field: parts[1]! });
        } else if (parts.length === 1 && (loops.has(parts[0]!) || allowPlainTopLevel)) {
          push({ kind: 'ui-text', prop: loops.get(parts[0]!) ?? parts[0]! });
        }
      }
    }
  };

  for (const scope of extractScopedLoops(clean)) {
    scanInterpolations(scope.body, new Map([[scope.alias, scope.prop]]), false);
  }
  scanInterpolations(clean, ngForLoops, true);
  return bindings;
}

function readStringLiteral(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

function propertyName(node: ts.PropertyName, ast: ts.SourceFile): string {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  return node.getText(ast).replace(/^['"]|['"]$/g, '');
}

function collectPropertyStrings(
  initializer: ts.Expression,
  field: string | undefined,
  ast: ts.SourceFile,
): Array<{ text: string; line: number; index: number }> {
  const results: Array<{ text: string; line: number; index: number }> = [];
  if (ts.isAsExpression(initializer) || ts.isSatisfiesExpression(initializer)) {
    return collectPropertyStrings(initializer.expression, field, ast);
  }
  if (!field) {
    const direct = readStringLiteral(initializer);
    if (direct !== undefined) {
      const line = ast.getLineAndCharacterOfPosition(initializer.getStart(ast)).line + 1;
      results.push({ text: direct, line, index: 0 });
      return results;
    }
    if (ts.isArrayLiteralExpression(initializer)) {
      initializer.elements.forEach((element, index) => {
        const value = readStringLiteral(element);
        if (value !== undefined) {
          const line = ast.getLineAndCharacterOfPosition(element.getStart(ast)).line + 1;
          results.push({ text: value, line, index });
        }
      });
    }
    return results;
  }

  if (!ts.isArrayLiteralExpression(initializer)) return results;
  initializer.elements.forEach((element, index) => {
    if (!ts.isObjectLiteralExpression(element)) return;
    for (const prop of element.properties) {
      if (!ts.isPropertyAssignment(prop) || propertyName(prop.name, ast) !== field) continue;
      const value = readStringLiteral(prop.initializer);
      if (value !== undefined) {
        const line = ast.getLineAndCharacterOfPosition(prop.initializer.getStart(ast)).line + 1;
        results.push({ text: value, line, index });
      }
    }
  });
  return results;
}

export function extractComponentTemplateUrl(file: string, source: string): string | undefined {
  if (!file.endsWith('.ts') || !source.includes('@Component') || !source.includes('templateUrl')) return undefined;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const statement of ast.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      const call = decorator.expression;
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'Component') continue;
      const options = call.arguments[0];
      if (!options || !ts.isObjectLiteralExpression(options)) continue;
      for (const prop of options.properties) {
        if (!ts.isPropertyAssignment(prop) || propertyName(prop.name, ast) !== 'templateUrl') continue;
        return readStringLiteral(prop.initializer);
      }
    }
  }
  return undefined;
}

export function extractComponentBoundData(
  file: string,
  source: string,
  externalTemplate?: string,
): ComponentBoundResult {
  const name = file.replaceAll('\\', '/');
  const keys: BoundKey[] = [];
  const uiText: UiText[] = [];
  if (!name.endsWith('.ts') || !source.includes('@Component')) return { keys, uiText };

  const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const prefix = name.replace(/\.ts$/i, '').replace(/[^\w.-]+/g, '.');

  for (const statement of ast.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    let inlineTemplate: string | undefined;
    let hasComponent = false;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      const call = decorator.expression;
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'Component') continue;
      hasComponent = true;
      const options = call.arguments[0];
      if (!options || !ts.isObjectLiteralExpression(options)) continue;
      for (const prop of options.properties) {
        if (!ts.isPropertyAssignment(prop) || propertyName(prop.name, ast) !== 'template') continue;
        inlineTemplate = readStringLiteral(prop.initializer);
      }
    }
    if (!hasComponent) continue;
    const html = inlineTemplate ?? externalTemplate;
    if (!html) continue;

    const bindings = findTemplateBindings(html);
    if (bindings.length === 0) continue;

    for (const member of statement.members) {
      if (!ts.isPropertyDeclaration(member) || !member.initializer) continue;
      const prop = propertyName(member.name, ast);
      for (const binding of bindings) {
        if (binding.prop !== prop) continue;
        for (const item of collectPropertyStrings(member.initializer, binding.field, ast)) {
          const text = item.text.replace(/\s+/g, ' ').trim();
          if (!text) continue;
          if (binding.kind === 'key' && binding.provider) {
            keys.push({ key: text, provider: binding.provider });
          } else if (binding.kind === 'ui-text') {
            if (!/\p{L}/u.test(text) || /^https?:\/\//i.test(text)) continue;
            const context = binding.field ? [prop, binding.field, String(item.index)] : [prop, String(item.index)];
            const fingerprint = createHash('sha256').update(JSON.stringify([name, context, text])).digest('hex').slice(0, 12);
            uiText.push({ key: 'ui.' + prefix + '.' + fingerprint, text, file: name, line: item.line });
          }
        }
      }
    }
  }

  return { keys, uiText };
}

export function extractUiText(file: string, source: string): UiText[] {
  const name = file.replaceAll('\\', '/');
  if (name.endsWith('.html')) return templateText(source, name, 0);
  if (!name.endsWith('.ts') || !source.includes('template') || !source.includes('@Component')) return [];

  const ast = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const messages: UiText[] = [];
  for (const statement of ast.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const decorator of ts.getDecorators(statement) ?? []) {
      const call = decorator.expression;
      if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'Component') continue;
      const options = call.arguments[0];
      if (!options || !ts.isObjectLiteralExpression(options)) continue;
      for (const property of options.properties) {
        if (!ts.isPropertyAssignment(property) || property.name.getText(ast).replace(/^['"]|['"]$/g, '') !== 'template') continue;
        const literal = property.initializer;
        if (!ts.isStringLiteral(literal) && !ts.isNoSubstitutionTemplateLiteral(literal)) continue;
        const position = ast.getLineAndCharacterOfPosition(literal.getStart(ast));
        messages.push(...templateText(literal.text, name, position.line));
      }
    }
  }
  return messages;
}
