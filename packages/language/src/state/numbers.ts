// Store a number under one key wherever it occurs: a literal, a fact,
// an attribute value or an intermediate result. Keep terminating decimals
// in the spelling used by the reader. A reduced fraction covers the rest.
function parts(value: string): [bigint, bigint] {
    if (value.includes('/')) {
        const [n, d] = value.split('/');
        return [BigInt(n), BigInt(d)];
    }
    const [integer, fraction = ''] = value.split('.');
    return [BigInt(integer + fraction), 10n ** BigInt(fraction.length)];
}

function canonical(n: bigint, d: bigint): string {
    if (!n) return '0';
    const sign = (n < 0n) !== (d < 0n) ? '-' : '';
    if (n < 0n) n = -n;
    if (d < 0n) d = -d;
    let a = n, b = d;
    while (b) [a, b] = [b, a % b];
    n /= a;
    d /= a;
    if (d === 1n) return sign + n;
    let rest = d, twos = 0, fives = 0;
    while (rest % 2n === 0n) { rest /= 2n; twos++; }
    while (rest % 5n === 0n) { rest /= 5n; fives++; }
    if (rest !== 1n) return sign + n + '/' + d;
    const places = Math.max(twos, fives);
    const digits = (n * (10n ** BigInt(places) / d)).toString().padStart(places + 1, '0');
    return sign + digits.slice(0, -places) + '.' + digits.slice(-places);
}

/** A number as one whole number over another, in lowest terms. */
export function fractionOf(value: string): readonly [bigint, bigint] {
    const [n, d] = parts(value);
    let [a, b] = [n < 0n ? -n : n, d];
    while (b) [a, b] = [b, a % b];
    return a ? [n / a, d / a] : [0n, 1n];
}

export function compareNumbers(left: string, right: string): number {
    const [a, b] = parts(left), [c, d] = parts(right);
    return a * d < b * c ? -1 : a * d > b * c ? 1 : 0;
}

export function calculate(op: string, left: string, right: string): string | undefined {
    const [a, b] = parts(left), [c, d] = parts(right);
    switch (op) {
        case '+': return canonical(a * d + b * c, b * d);
        case '-': return canonical(a * d - b * c, b * d);
        case '*': return canonical(a * c, b * d);
        case '/': return c ? canonical(a * d, b * c) : undefined;
        default: throw new Error('Unknown arithmetic operator ' + op);
    }
}

// JSON may spell a finite simulator value in exponential notation.
// Convert the supplied digits before comparing them with state literals.
export function fromNumber(value: number): string {
    const [mantissa, exponent] = String(value).split('e');
    if (!exponent) return mantissa;
    const [n, d] = parts(mantissa), power = BigInt(exponent);
    return power > 0n ? canonical(n * 10n ** power, d) : canonical(n, d * 10n ** -power);
}
