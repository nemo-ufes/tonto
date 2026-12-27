/** Formulas of the typed first-order form of TPTP, as far as `tptp.ts` writes them. */
export interface Term { readonly name: string; readonly args: readonly Term[] }
export type Tree = boolean
    | { readonly op: '~'; readonly arg: Tree }
    | { readonly op: '&' | '|'; readonly args: readonly Tree[] }
    | { readonly op: '=>' | '<=>' | '='; readonly args: readonly [Tree, Tree] | readonly [Term, Term] }
    | Quantified
    | { readonly op: 'atom'; readonly term: Term };
export interface Quantified { readonly op: '!' | '?'; readonly variables: readonly (readonly [string, string])[]; readonly body: Tree }

/** One statement of a problem: its name, its role and what it says. */
export const STATEMENT = /^tff\((\w+), (\w+),\s*([^]*?)\)\.(?: *%.*)?$/gm;
const TOKEN = /\s*(-?\d+(?:\/\d+)?|\$?\w+|<=>|=>|!=|[()[\],:&|~=!?])/y;

/** Trees are not changed, so problems with the same statements share them. */
const trees = new Map<string, Tree>(), SOME = 5_000;

export function treeOf(text: string): Tree {
    const known = trees.get(text);
    if (known !== undefined) return known;
    if (trees.size > SOME) trees.clear();
    const tree = new Reader(text).read();
    trees.set(text, tree);
    return tree;
}

/** Reads what `tptp.ts` writes. */
class Reader {
    private readonly tokens: string[] = [];
    private at = 0;

    constructor(text: string) {
        TOKEN.lastIndex = 0;
        for (let found = TOKEN.exec(text); found; found = TOKEN.exec(text)) this.tokens.push(found[1]);
    }

    read(): Tree {
        const tree = this.formula();
        if (this.at < this.tokens.length) throw new Error(`Unexpected ${this.tokens[this.at]}`);
        return tree;
    }

    private is(token: string): boolean {
        if (this.tokens[this.at] !== token) return false;
        this.at++;
        return true;
    }

    private expect(token: string): void {
        if (!this.is(token)) throw new Error(`Expected ${token} and not ${this.tokens[this.at]}`);
    }

    private formula(): Tree {
        const first = this.unit(), op = this.tokens[this.at];
        if (op === '&' || op === '|') {
            const args = [first];
            while (this.is(op)) args.push(this.unit());
            return { op, args };
        }
        if (op !== '=>' && op !== '<=>') return first;
        this.at++;
        return { op, args: [first, this.unit()] };
    }

    private unit(): Tree {
        const op = this.tokens[this.at];
        if (this.is('~')) return { op: '~', arg: this.unit() };
        if (this.is('(')) {
            const inner = this.formula();
            this.expect(')');
            return inner;
        }
        if (op === '!' || op === '?') {
            this.at++;
            this.expect('[');
            const variables: [string, string][] = [];
            do {
                const name = this.tokens[this.at++];
                this.expect(':');
                variables.push([name, this.tokens[this.at++]]);
            } while (this.is(','));
            this.expect(']');
            this.expect(':');
            return { op, variables, body: this.unit() };
        }
        const left = this.term();
        if (this.is('=')) return { op: '=', args: [left, this.term()] };
        if (this.is('!=')) return { op: '~', arg: { op: '=', args: [left, this.term()] } };
        return left.name === '$true' || (left.name === '$false' ? false : { op: 'atom', term: left });
    }

    private term(): Term {
        const name = this.tokens[this.at++], args: Term[] = [];
        if (this.is('(')) {
            do args.push(this.term()); while (this.is(','));
            this.expect(')');
        }
        return { name, args };
    }
}

/** What the arithmetic of a prover does not know of products, by a name for each. One that calculates needs none of it. */
export const PRODUCTS: Readonly<Record<string, string>> = Object.fromEntries([['positive', '$greater'], ['not_negative', '$greatereq']].map(([word, is]) => [word, `! [X: $rat, Y: $rat]: ((${is}(X, 0/1) & ${is}(Y, 0/1)) => ${is}($product(X, Y), 0/1))`]));
