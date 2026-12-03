/**
 * baseline.test.ts — keyword baseline tests (Slice C).
 * Known inputs => known areas / kinds; no match => "unsure".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  predictAreaKeyword,
  predictKindKeyword,
  type Area,
} from '../baseline';

const AREAS: Area[] = [
  { name: 'Turbopack', description: 'The Turbopack bundler and dev server.' },
  { name: 'Webpack', description: 'The Webpack bundler.' },
  { name: 'Image (next/image)', description: 'next/image component and image optimization.' },
  { name: 'Font (next/font)', description: 'next/font loading and optimization.' },
  { name: 'Middleware', description: 'Middleware execution and routing.' },
  { name: 'CSS', description: 'CSS support, modules, and styling.' },
  { name: 'Metadata', description: 'Metadata API and Open Graph tags.' },
  { name: 'Server Actions', description: 'Server Actions.' },
  { name: 'Route Handlers', description: 'Route Handlers.' },
  { name: 'Cache Components', description: 'Cache Components, data cache and fetch cache.' },
  { name: 'Internationalization', description: 'i18n routing and locales.' },
  { name: 'Error Handling', description: 'Error boundaries and error handling.' },
  { name: 'Loading UI and Streaming', description: 'Loading UI and streaming.' },
];

test('turbopack keyword => Turbopack', () => {
  const r = predictAreaKeyword(
    { number: 1, title: 'Turbopack dev server crashes on rebuild', body: 'turbopack reloads forever' },
    AREAS,
  );
  assert.equal(r.area, 'Turbopack');
});

test('webpack keyword => Webpack', () => {
  const r = predictAreaKeyword(
    { number: 2, title: 'Webpack build fails on Windows', body: 'webpack emits an empty manifest' },
    AREAS,
  );
  assert.equal(r.area, 'Webpack');
});

test('next/image => Image (next/image)', () => {
  const r = predictAreaKeyword(
    { number: 3, title: 'next/image blur placeholder broken', body: 'The Image component shows no placeholder.' },
    AREAS,
  );
  assert.equal(r.area, 'Image (next/image)');
});

test('middleware keyword => Middleware', () => {
  const r = predictAreaKeyword(
    { number: 4, title: 'Middleware redirect loop', body: 'middleware runs twice per request' },
    AREAS,
  );
  assert.equal(r.area, 'Middleware');
});

test('server actions phrase => Server Actions', () => {
  const r = predictAreaKeyword(
    { number: 5, title: 'Server Action returns stale data', body: 'calling a server action twice returns cached result' },
    AREAS,
  );
  assert.equal(r.area, 'Server Actions');
});

test('no matching keyword => unsure', () => {
  const r = predictAreaKeyword(
    { number: 6, title: 'Something odd happens sometimes', body: 'Not sure what triggers it.' },
    AREAS,
  );
  assert.equal(r.area, 'unsure');
});

test('kind: crash/error wording => bug', () => {
  assert.equal(
    predictKindKeyword({ number: 1, title: 'App crashes on startup', body: 'It throws an error.' }).kind,
    'bug',
  );
});

test('kind: feature request wording => Improvement', () => {
  assert.equal(
    predictKindKeyword({ number: 2, title: 'Feature request: add support for X', body: 'It would be nice to improve this.' }).kind,
    'Improvement',
  );
});

test('kind: docs wording => Documentation', () => {
  assert.equal(
    predictKindKeyword({ number: 3, title: 'Typo in the docs', body: 'The documentation page has a mistake.' }).kind,
    'Documentation',
  );
});

test('kind: no signal => unsure', () => {
  assert.equal(
    predictKindKeyword({ number: 4, title: 'Question about behaviour', body: 'Is this expected?' }).kind,
    'unsure',
  );
});
