// All dates are calendar days. Never parse localized strings or shift through local time.
function filenameDates(stem) {
    const dates = [];
    const pattern = /(?<![\p{L}\p{N}])(?:\d{8}|\d{4}([._ -])\d{1,2}\1\d{1,2}|\d{1,2}([._ -])\d{1,2}\2\d{4})(?![\p{L}\p{N}])/gu;
    for (const match of stem.matchAll(pattern)) {
        const raw = match[0];
        const start = match.index;
        function add(year, month, day) {
            if (year < 1800 || year > 2199) return;
            const date = new Date(Date.UTC(+year, month - 1, +day));
            if (date.getUTCFullYear() !== +year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== +day) return;
            const iso = date.toISOString().slice(0, 10);
            if (!dates.some(d => d.start === start && d.iso === iso)) dates.push({ start, raw, iso });
        }
        // Day-first and US month-first are indistinguishable for some dates.
        function yearLast(a, b, year) {
            add(year, b, a);
            add(year, a, b);
        }
        if (/^\d{8}$/.test(raw)) {
            add(raw.slice(0, 4), raw.slice(4, 6), raw.slice(6));
            yearLast(raw.slice(0, 2), raw.slice(2, 4), raw.slice(4));
        } else {
            const [a, b, c] = raw.split(/[._ -]/);
            if (a.length === 4) add(a, b, c);
            else yearLast(a, b, c);
        }
    }
    return dates;
}

// Remove one token, its enclosing brackets and redundant separators at the join.
// Keep punctuation inside the title, including initials, decimals and hyphenated names.
function withoutToken(text, start, length) {
    let left = text.slice(0, start);
    let right = text.slice(start + length);
    if ((left.trimEnd().endsWith('(') && right.trimStart().startsWith(')')) ||
        (left.trimEnd().endsWith('[') && right.trimStart().startsWith(']'))) {
        left = left.trimEnd().slice(0, -1);
        right = right.trimStart().slice(1);
    }
    const tightLeft = /[._]$/.test(left);
    const tightRight = /^[._]/.test(right);
    const before = (tightLeft ? left.slice(0, -1) : left.trimEnd().replace(/(?:^|\s)[–—|-]$/u, '')).trimEnd();
    const after = (tightRight ? right.slice(1) : right.trimStart().replace(/^[–—|-](?:\s|$)/u, '')).trimStart();
    if (!before) return after;
    if (!after) return before;
    left = left.trimEnd();
    right = right.trimStart();
    if (left !== before && right !== after) right = after;
    return left + (tightLeft || tightRight ? '' : ' ') + right;
}

function studioKey(value) {
    return value.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '');
}

// Only strip a complete trailing resolution token. Bare numbers can be scene IDs.
function stripResolution(text) {
    const cleaned = text.replace(/(?:[\s._–—-]+|(?=[[(]))[[(]?(?:(?:240|360|480|576|720|1080|1440|2160|4320)[pi]|[48]k)[\])]?\s*$/iu, '');
    return cleaned || text;
}

function studioCandidates(text, names, path) {
    const library = new Map();
    for (const name of names) library.set(studioKey(name), name);
    const bracket = /^\[([^\]]+)\]/.exec(text);
    const candidates = [];
    const delimiter = /\s+[-–—|]\s+/u;
    const segments = text.split(delimiter);
    function consider(raw, start, prefix, spelling = raw) {
        const key = studioKey(raw);
        if (!key || !/\p{L}/u.test(raw) || candidates.some(item => item.start === start && item.raw === raw)) return;
        const known = library.get(key);
        if (!withoutToken(text, start, raw.length)) return;
        candidates.push({ name: known && known !== raw ? known : spelling, raw, start, prefix, known: !!known });
    }
    if (bracket && !/^(?:hd|uhd|sd|4k|8k|\d+[pi]|hevc|x26[45]|web-dl)$/i.test(bracket[1].trim())) {
        // Recover mixed case from a matching parent prefix, never its years or quality labels.
        const raw = bracket[1].trim();
        const parent = path.split(/[\\/]/).at(-2) || '';
        const prefix = parent.slice(0, raw.length);
        const matches = raw === raw.toLowerCase() && prefix.toLowerCase() === raw
            && !/[\p{L}\p{N}]/u.test(parent[raw.length] || '');
        consider(raw, text.indexOf(raw), true, matches ? prefix : raw);
    }
    // A delimited library studio can appear at either end or between title segments.
    let offset = 0;
    for (const [index, part] of segments.entries()) {
        const start = text.indexOf(part, offset);
        offset = start + part.length;
        const raw = part.replace(/^\[(.+)\]$|^\((.+)\)$/u, '$1$2').trim();
        consider(raw, start + part.indexOf(raw), !bracket && index === 0 && segments.length > 1 && raw.length <= 80);
    }
    for (const match of text.matchAll(/\[([^\]]+)\]|\(([^)]+)\)/g)) {
        consider(match[1] || match[2], match.index + 1, false);
    }
    // Undelimited edge names need a library match, never just a guess from the first word.
    if (!candidates.some(item => item.known)) {
        for (const separator of text.matchAll(/[\s._]+/g)) {
            const end = separator.index + separator[0].length;
            const prefix = text.slice(0, separator.index);
            const suffix = text.slice(end);
            for (const [raw, start] of [[prefix, 0], [suffix, end]]) {
                const key = studioKey(raw);
                if (key.length >= 4 && library.has(key)) consider(raw, start, false);
            }
        }
    }
    return candidates;
}

function suggestFilename(stem, names, date, path = '') {
    const text = stripResolution(date ? withoutToken(stem, date.start, date.raw.length) : stem);
    const candidates = studioCandidates(text, names, path);
    const known = candidates.filter(c => c.known);
    const studio = known.length > 1 ? null : known[0] || candidates.find(c => c.prefix);
    return {
        studio,
        candidates,
        titleFor(value) {
            const match = candidates.find(c => studioKey(c.name) === studioKey(value));
            const source = match || (value && studio);
            const title = stripResolution(source ? withoutToken(text, source.start, source.raw.length) : text);
            if (!title) return stem;
            return value ? value + ' - ' + title : title;
        }
    };
}
