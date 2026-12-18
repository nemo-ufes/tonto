/**
 * The statements of a Turtle document as the exports write it, each one
 * line of text that does not depend on layout: `subject predicate object`,
 * a node written in place spelled out with its pairs in order, and an
 * anonymous subject -- `[] a owl:AllDisjointClasses ; …` -- as one
 * statement of its own. Enough Turtle for what `Graph.render` writes, so
 * that two exports can be compared triple by triple, not line by line.
 */
export function statementsOf(turtle: string): Set<string> {
    const tokens = tokenize(turtle);
    let index = 0;
    const peek = (): string | undefined => tokens[index];
    const next = (): string => {
        const token = tokens[index++];
        if (token === undefined) throw new Error('Unexpected end of Turtle.');
        return token;
    };
    const expect = (wanted: string): void => {
        const token = next();
        if (token !== wanted) throw new Error(`Expected "${wanted}" in Turtle, found "${token}".`);
    };
    const term = (): string => {
        const token = next();
        if (token === '[') {
            const pairs = predicateObjects(']');
            expect(']');
            return `[ ${pairs.sort().join(' ; ')} ]`;
        }
        if (token === '(') {
            const items: string[] = [];
            while (peek() !== ')') items.push(term());
            expect(')');
            return `( ${items.join(' ')} )`;
        }
        return token === 'a' ? 'rdf:type' : token;
    };
    const predicateObjects = (end: string): string[] => {
        const pairs: string[] = [];
        while (peek() !== end && peek() !== undefined) {
            const predicate = term();
            pairs.push(`${predicate} ${term()}`);
            while (peek() === ',') {
                next();
                pairs.push(`${predicate} ${term()}`);
            }
            if (peek() === ';') next();
        }
        return pairs;
    };
    const statements = new Set<string>();
    while (index < tokens.length) {
        if (peek() === '@prefix') {
            next(); next(); next(); expect('.');
            continue;
        }
        if (peek() === '[' && tokens[index + 1] === ']') {
            index += 2;
            statements.add(`[] ${predicateObjects('.').sort().join(' ; ')}`);
            expect('.');
            continue;
        }
        const subject = term();
        for (const pair of predicateObjects('.')) statements.add(`${subject} ${pair}`);
        expect('.');
    }
    return statements;
}

function tokenize(turtle: string): string[] {
    const tokens: string[] = [];
    const pattern = /\s+|#[^\n]*|<[^>]*>|"""(?:[^\\]|\\[\s\S])*?"""(?:@[\w-]+|\^\^\S+)?|"(?:[^"\\]|\\.)*"(?:@[\w-]+|\^\^[^\s;,)\]]+)?|[[\]();,]|\.(?=\s|$)|[^\s;,()[\]"<]+/gy;
    let match: RegExpExecArray | null;
    while (pattern.lastIndex < turtle.length && (match = pattern.exec(turtle))) {
        const token = match[0];
        if (/^\s/.test(token) || token.startsWith('#')) continue;
        tokens.push(token);
    }
    if (pattern.lastIndex < turtle.length) throw new Error(`Turtle not understood at ${turtle.slice(pattern.lastIndex, pattern.lastIndex + 40)}`);
    return tokens;
}

/** A statement's text with its literals blanked, so that documentation mentioning a name does not count as a reference. */
export function withoutLiterals(statement: string): string {
    return statement
        .replace(/"""(?:[^\\]|\\[\s\S])*?"""/g, '""')
        .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

/** Whether a statement refers to gUFO: its prefix, or its namespace as an IRI. */
export function refersToGufo(statement: string): boolean {
    const text = withoutLiterals(statement);
    return /(?:^|[\s([])gufo:/.test(text) || text.includes('<http://purl.org/nemo/gufo#');
}
