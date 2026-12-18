import { createHash } from 'node:crypto';
import { defaultTreeAdapter, parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import ts from 'typescript';

export interface UiText {
  key: string;
  text: string;
  file: string;
  line: number;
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
    const text = node.value.replace(/\s+/g, ' ').trim();
    // Angular expressions and control-flow syntax can appear as HTML text nodes.
    if (!/\p{L}/u.test(text) || /[{}]|^@(?:if|else|for|empty|switch|case|default|defer|placeholder|loading|error|let)\b/.test(text)) return;
    const fingerprint = createHash('sha256').update(JSON.stringify([file, context, text])).digest('hex').slice(0, 12);
    const leading = node.value.match(/^\s*/)?.[0] ?? '';
    const line = lineOffset + node.sourceCodeLocation.startLine + (leading.match(/\n/g)?.length ?? 0);
    messages.push({ key: 'ui.' + prefix + '.' + fingerprint, text, file, line });
  }

  fragment.childNodes.forEach(child => visit(child, []));
  return messages;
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
