/** The built-in datatypes whose literals pair the name of the type with an ISO 8601 value. */
export const temporalTypes = ['date', 'time', 'datetime'] as const;
export type Temporal = typeof temporalTypes[number];

export const isTemporal = (name: string): name is Temporal => (temporalTypes as readonly string[]).includes(name);

const calendar = /^(\d{4})-(\d\d)-(\d\d)$/;
const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/;
const day = 24 * 60;
const pad = (n: number) => String(n).padStart(2, '0');

function readDate(text: string): string | undefined {
    const [, year, month, date] = calendar.exec(text) ?? [];
    if (!year) return undefined;
    // JavaScript moves 30 February into March, so compare what comes back.
    const moment = new Date(0);
    moment.setUTCFullYear(Number(year), Number(month) - 1, Number(date));
    return moment.getUTCMonth() + 1 === Number(month) && moment.getUTCDate() === Number(date) ? text : undefined;
}

// Seconds are optional and an offset is not part of the value, so two
// spellings of one time get one spelling here. `days` is how far the offset
// moves the date.
function readTime(text: string): { value: string; days: number } | undefined {
    const [, hour, minute, second = '00', fraction = '', offset] = clock.exec(text) ?? [];
    if (!hour) return undefined;
    const [ahead, behind] = offset && offset !== 'Z' ? offset.slice(1).split(':').map(Number) : [0, 0];
    const minutes = Number(hour) * 60 + Number(minute) - (offset?.startsWith('-') ? -1 : 1) * (ahead * 60 + behind);
    const days = Math.floor(minutes / day), local = minutes - days * day;
    const digits = fraction.replace(/0+$/, '');
    return { days, value: `${pad(Math.floor(local / 60))}:${pad(local % 60)}:${second}${digits && '.' + digits}${offset ? 'Z' : ''}` };
}

/** The one spelling of a value, or nothing if the text denotes none of that type. */
export function readTemporal(type: Temporal, text: string): string | undefined {
    const write = (value?: string) => value && `${type} "${value}"`;
    if (type === 'date') return write(readDate(text));
    if (type === 'time') return write(readTime(text)?.value);
    const [date, time, ...rest] = text.split('T');
    const at = time && !rest.length ? readTime(time) : undefined;
    if (!at || !readDate(date)) return undefined;
    const moment = new Date(date + 'T00:00:00Z');
    moment.setUTCDate(moment.getUTCDate() + at.days);
    const moved = moment.toISOString();
    // Beyond four digits of a year the spellings no longer sort as the values do.
    return /^\d{4}-/.test(moved) ? write(`${moved.slice(0, 10)}T${at.value}`) : undefined;
}

/** The value one day later or earlier for a date, and one second for the others. */
export function shiftTemporal(value: string, by: 1 | -1): string | undefined {
    const [, type, text] = /^(\w+) "(.*)"$/.exec(value)!, zone = text.endsWith('Z') ? 'Z' : '';
    const start = type === 'date' ? text + 'T00:00:00Z' : (type === 'time' ? '2000-01-01T' : '') + text.replace(/Z?$/, 'Z');
    const moved = new Date(new Date(start).getTime() + by * (type === 'date' ? 24 * 60 * 60 : 1) * 1000).toISOString().slice(0, 19);
    // Going past midnight or a year of four digits leaves the values in order.
    if (type === 'time' && !moved.startsWith('2000-01-01')) return undefined;
    return readTemporal(type as Temporal, type === 'date' ? moved.slice(0, 10) : (type === 'time' ? moved.slice(11) : moved) + zone);
}

/** Whether only one of two values fixes its offset, so that neither is known to be earlier. */
export function incomparable(left: string, right: string): boolean {
    return left.endsWith('Z"') !== right.endsWith('Z"');
}

export function compareTemporal(left: string, right: string): number {
    const [a, b] = [left, right].map(v => v.replace(/Z?"$/, ''));
    return a < b ? -1 : a > b ? 1 : 0;
}
