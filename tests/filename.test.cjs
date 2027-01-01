const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const source = readFileSync(join(__dirname, '../src/Jellyfin.Plugin.MetadataToolkit/Web/filename.js'), 'utf8');
const { filenameDates, suggestFilename } = new Function(source + '\nreturn { filenameDates, suggestFilename };')();

const dates = value => filenameDates(value).map(d => d.iso);
function preview(stem, names = []) {
    const options = filenameDates(stem);
    const suggestion = suggestFilename(stem, names, options.length === 1 ? options[0] : null);
    const studio = suggestion.studio?.name || '';
    return { studio, title: suggestion.titleFor(studio) };
}

test('finds dates in either order, compact and separated, anywhere in the stem', () => {
    for (const value of ['20120913', '13092012', '2012-09-13', '13-09-2012', '2012.9.13',
        '13_09_2012', '13 9 2012', '09-13-2012', '09132012']) {
        for (const stem of [value + ' - Film', 'Film (' + value + ')', 'Film_' + value + '_HD']) {
            assert.deepEqual(dates(stem), ['2012-09-13'], stem);
        }
    }
});

test('rejects invalid dates, fragmentary years and parts of identifiers', () => {
    for (const value of ['(2012)', '2012-09', '2012-02-31', '2021-02-29', '31.04.2024', '20121301',
        '2100-02-29', '00-11-2020', '1080p', 'A20120913', '1201209130', '20120913HD']) {
        assert.deepEqual(dates(value), [], value);
    }
    assert.deepEqual(dates('[29.02.2000]'), ['2000-02-29']);
});

test('offers multiple interpretations and only removes a chosen date', () => {
    assert.deepEqual(dates('03042012'), ['2012-04-03', '2012-03-04']);
    assert.deepEqual(dates('03-03-2012'), ['2012-03-03']);
    const stem = 'Film (2012-09-13) [13.01.2024]';
    const options = filenameDates(stem);
    assert.deepEqual(options.map(d => d.iso), ['2012-09-13', '2024-01-13']);
    assert.equal(preview(stem).title, stem);
    assert.equal(suggestFilename(stem, [], options[1]).titleFor(''), 'Film (2012-09-13)');
});

test('separates the studio and preserves punctuation, names and title separators', () => {
    const result = { studio: 'RiverStudio', title: 'RiverStudio - The Journey. Sam & Kim' };
    for (const stem of ['RiverStudio - The Journey. Sam & Kim (2012-09-13)',
        '20120913 - RiverStudio – The Journey. Sam & Kim',
        'RiverStudio — 13-09-2012 — The Journey. Sam & Kim',
        'RiverStudio - The Journey. (13-09-2012) Sam & Kim']) {
        assert.deepEqual(preview(stem), result, stem);
    }
    assert.equal(preview('Studio - Short - Part 2 (2020-01-19)').title, 'Studio - Short - Part 2');
    assert.equal(preview('Studio - Story. (2020-01-19)').title, 'Studio - Story.');
    assert.equal(preview('Film_20120913_HD').title, 'Film_HD');
});

test('prefers canonical studio names anywhere in the filename and allows corrections', () => {
    const names = ['River Studio'];
    for (const stem of ['Film - RiverStudio', 'Film [River Studio]', 'Film_River.Studio', 'River Studio Film']) {
        assert.deepEqual(preview(stem, names), { studio: 'River Studio', title: 'River Studio - Film' }, stem);
    }
    assert.deepEqual(preview('Film - RiverStudio - Part 2', names), { studio: 'River Studio', title: 'River Studio - Film - Part 2' });
    const proposed = suggestFilename('Film - NewStudio', [], null);
    assert.equal(proposed.titleFor('NewStudio'), 'NewStudio - Film');
    assert.equal(proposed.titleFor(''), 'Film - NewStudio');
    assert.equal(preview('Film - River - Part 2', ['Film', 'River']).studio, '');
});

test('avoids guessing a studio from an undelimited name or a numeric prefix', () => {
    for (const stem of ['The Title', '12 - The Title', 'A-Title', '2020-03-01', 'FVP057']) {
        assert.deepEqual(preview(stem), { studio: '', title: stem });
    }
});

test('bracketed studios use library or matching folder casing while preserving scene numbers', () => {
    const stem = '[riverstudio] 704 The Journey 720p';
    const path = '/data/RiverStudio 2011-2014 HD/' + stem + '.mp4';
    const suggestion = suggestFilename(stem, [], null, path);
    assert.equal(suggestion.studio.name, 'RiverStudio');
    assert.equal(suggestion.titleFor(suggestion.studio.name), 'RiverStudio - 704 The Journey');
    assert.equal(suggestion.titleFor('Edited'), 'Edited - 704 The Journey');
    assert.equal(preview(stem, ['RiverStudio']).title, 'RiverStudio - 704 The Journey');
    assert.equal(suggestFilename(stem, [], null, '/RiverStudioPlus/' + stem).studio.name, 'riverstudio');
});

test('only removes trailing resolution labels, leaving title numbers and dates intact', () => {
    for (const suffix of [' 720p', '.1080P', ' [2160p]', ' (4K)', '_480p']) {
        assert.equal(preview('Studio - 704 Film' + suffix).title, 'Studio - 704 Film');
    }
    assert.equal(preview('Film 720p Special 704').title, 'Film 720p Special 704');
    assert.equal(preview('[HD] Movie 720').studio, '');
    assert.equal(preview('Studio - Movie 720p (2012-09-13)').title, 'Studio - Movie');
});
