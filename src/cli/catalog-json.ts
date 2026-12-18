type JsonObject = Record<string, unknown>;

function object(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readCatalog(raw: string, locale: string) {
  const data: unknown = JSON.parse(raw);
  if (!object(data)) throw Error('Expected a JSON object for ' + locale);

  // Angular CLI's JSON translation file wraps its messages in "translations".
  const wrapped = typeof data.locale === 'string' && object(data.translations);
  const tree = wrapped ? data.translations as JsonObject : data;
  const values: Record<string, string> = Object.create(null);
  const paths = new Map<string, string[]>();
  let nested = false;
  function visit(node: JsonObject, prefix: string[]) {
    for (const [name, member] of Object.entries(node)) {
      const path = [...prefix, name];
      const key = path.join('.');
      if (typeof member === 'string') {
        if (paths.has(key)) throw Error('Ambiguous translation key ' + key + ' in ' + locale);
        values[key] = member;
        paths.set(key, path);
      } else if (object(member)) {
        nested = true;
        visit(member, path);
      } else {
        throw Error('Expected a string or translation object for ' + key + ' in ' + locale);
      }
    }
  }
  visit(tree, []);

  return {
    values,
    paths,
    nested,
    render(next: Record<string, string>, knownPaths: Map<string, string[]>, defaultNested: boolean) {
      const output: JsonObject = JSON.parse(JSON.stringify(tree));
      for (const [key, value] of Object.entries(next)) {
        const path = paths.get(key) ?? knownPaths.get(key) ?? (defaultNested ? key.split('.') : [key]);
        let entry = output;
        for (const segment of path.slice(0, -1)) {
          if (!Object.hasOwn(entry, segment)) {
            Object.defineProperty(entry, segment, {
              value: Object.create(null), writable: true, enumerable: true, configurable: true,
            });
          }
          const child = entry[segment];
          if (!object(child)) throw Error('Translation path conflicts with an existing value for ' + key + ' in ' + locale);
          entry = child;
        }
        const leaf = path[path.length - 1]!;
        if (Object.hasOwn(entry, leaf) && object(entry[leaf])) {
          throw Error('Translation key conflicts with an existing object for ' + key + ' in ' + locale);
        }
        Object.defineProperty(entry, leaf, { value, writable: true, enumerable: true, configurable: true });
      }
      return JSON.stringify(wrapped ? { ...data, translations: output } : output, null, 2) + '\n';
    },
  };
}
