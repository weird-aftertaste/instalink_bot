import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPosts, videoFromInstagramEmbed } from '../tgcloud/lib/links.js';
import { resolveVideo, MediaError } from '../tgcloud/lib/resolver.js';

const post = extractPosts({ text: 'https://www.instagram.com/reel/DgM43_Qo7tL/?jplx=tracking' })[0];
const media = 'https://scontent.cdninstagram.com/video.mp4?a=1&b=2';
const logger = { warn() {} };
const config = { embedOrigins: ['https://embed.example.com', 'https://backup.example.com'], fetchAttempts: 1, maxMetadataChars: 1000000 };

function htmlResponse(body) {
  return new Response(body, { headers: { 'content-type': 'text/html' } });
}

test('extracts media JSON with normal and nested string escaping without executing scripts', () => {
  const json = JSON.stringify({ video_url: media });
  for (const body of [json, JSON.stringify(json), JSON.stringify(JSON.stringify(json))]) {
    assert.equal(videoFromInstagramEmbed(`<script>${body}</script>`), media);
  }
  assert.equal(videoFromInstagramEmbed('{"video_url":null}'), null);
  assert.equal(videoFromInstagramEmbed('{"video_url":"javascript:alert(1)"}'), null);
  assert.equal(videoFromInstagramEmbed('{"video_url":"bad\\qescape"}'), null);
});

test('uses the public Instagram embed after a preview service returns 404, stripping tracking', async () => {
  const requests = [];
  const url = await resolveVideo(post, { config, logger, fetch: async request => {
    requests.push(request);
    if (request.startsWith(config.embedOrigins[0])) return new Response('', { status: 404 });
    return htmlResponse(`<script>${JSON.stringify(JSON.stringify({ video_url: media }))}</script>`);
  } });
  assert.equal(url, media);
  assert.equal(requests.length, 2);
  assert.equal(requests[1], 'https://www.instagram.com/reel/DgM43_Qo7tL/embed/');
});

test('rejects embed pages without video or with untrusted video hosts', async () => {
  for (const body of ['login required', '{"video_url":"https://evil.com/video.mp4"}']) {
    await assert.rejects(resolveVideo(post, { config, logger, fetch: async request =>
      request.startsWith(config.embedOrigins[0]) ? new Response('', { status: 404 }) : htmlResponse(body),
    }), MediaError);
  }
});

test('direct Instagram fallback can be disabled and is never used for X posts', async () => {
  for (const [input, options] of [[post, { ...config, instagramEmbedFallback: false }],
    [extractPosts({ text: 'https://x.com/NASA/status/12345' })[0], { ...config, xEmbedOrigin: 'https://fxtwitter.com' }]]) {
    const requests = [];
    await assert.rejects(resolveVideo(input, { config: options, logger, fetch: async request => {
      requests.push(request);
      return new Response('', { status: 404 });
    } }), MediaError);
    assert.ok(requests.every(url => !url.includes('www.instagram.com')));
  }
});
