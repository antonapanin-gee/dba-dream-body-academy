// @ts-check
// Раунд 4, этап 2, пункт 3 (v1.22.0): «Видео-пример» — link parsing, the exercise screen button,
// the catalogue card link and editor, the constructor payload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoLink, videoUrlProblem, exerciseVideoUrl, demoVideoHtml, cardVideoLinkHtml, videoEditorHtml } from '../js/supabase/exercise-video.js';
import { templatePayloadFromDraftExercises } from '../js/supabase/trainee-assign.js';
import { normalizeSessionDetail } from '../js/supabase/session-editor.js';

test('videoLink: YouTube forms → youtube-nocookie embed', () => {
  for (const u of ['https://youtu.be/abcDEF12345', 'https://www.youtube.com/watch?v=abcDEF12345&t=10', 'https://m.youtube.com/watch?v=abcDEF12345',
    'https://youtube.com/shorts/abcDEF12345', 'https://www.youtube.com/embed/abcDEF12345']) {
    assert.equal(videoLink(u)?.embed, 'https://www.youtube-nocookie.com/embed/abcDEF12345?rel=0', u);
  }
  assert.equal(videoLink('https://www.youtube.com/watch?v=short')?.kind, 'link', 'a bad id is just a link');
});

test('videoLink: Vimeo, Rutube, Google Drive; other https → link; not https → null', () => {
  assert.equal(videoLink('https://vimeo.com/76979871')?.embed, 'https://player.vimeo.com/video/76979871?dnt=1');
  assert.equal(videoLink('https://rutube.ru/video/0123456789ABCDEF0123456789abcdef/')?.embed, 'https://rutube.ru/play/embed/0123456789abcdef0123456789abcdef');
  assert.equal(videoLink('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')?.embed, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview');
  assert.deepEqual(videoLink('https://example.com/v.mp4'), { kind: 'link', url: 'https://example.com/v.mp4', embed: null, label: 'example.com' });
  for (const bad of ['', 'http://youtu.be/abcDEF12345', 'javascript:alert(1)', 'https://', 'youtu.be/abcDEF12345', 'https://a.b/ c', 'https://x.y/' + 'a'.repeat(500)]) {
    assert.equal(videoLink(bad), null, bad);
  }
});

test('videoUrlProblem: empty ok, non-https and too long explained', () => {
  assert.equal(videoUrlProblem(''), '');
  assert.equal(videoUrlProblem('https://youtu.be/abcDEF12345'), '');
  assert.match(videoUrlProblem('http://x.ru'), /https:\/\//);
  assert.match(videoUrlProblem('https://x.y/' + 'a'.repeat(500)), /500/);
});

test('exerciseVideoUrl: the workout link first, else the catalogue link', () => {
  assert.equal(exerciseVideoUrl({ video_url: 'https://youtu.be/abcDEF12345', catalogue_video_url: 'https://vimeo.com/76979871' }), 'https://youtu.be/abcDEF12345');
  assert.equal(exerciseVideoUrl({ video_url: null, catalogue_video_url: 'https://vimeo.com/76979871' }), 'https://vimeo.com/76979871');
  assert.equal(exerciseVideoUrl({ video_url: 'http://bad', catalogue_video_url: null }), '');
});

test('demoVideoHtml: closed button, open player in a sandboxed iframe, other links open in a new tab', () => {
  const closed = demoVideoHtml('https://youtu.be/abcDEF12345', { id: 'se1' });
  assert.match(closed, /data-ex-video-toggle="se1"[^>]*onclick="toggleExVideo\('se1'\)"[^>]*aria-expanded="false">▶ Как выполнять/);
  assert.doesNotMatch(closed, /iframe/);
  const open = demoVideoHtml('https://youtu.be/abcDEF12345', { id: 'se1', open: true });
  assert.match(open, /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/abcDEF12345\?rel=0"/);
  assert.match(open, /sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"/);
  assert.match(open, /✕ Скрыть видео/);
  const link = demoVideoHtml('https://example.com/a?b=1&c="x"');
  assert.match(link, /data-ex-video="link"/);
  assert.match(link, /target="_blank" rel="noopener noreferrer nofollow"/);
  assert.doesNotMatch(link, /"x"/, 'quotes are escaped');
  assert.equal(demoVideoHtml('javascript:alert(1)'), '');
  assert.equal(demoVideoHtml(null), '');
});

test('cardVideoLinkHtml / videoEditorHtml', () => {
  assert.match(cardVideoLinkHtml('https://vimeo.com/76979871'), /data-card-video>▶ Видео-пример</);
  assert.equal(cardVideoLinkHtml(''), '');
  const ed = videoEditorHtml({ id: 'x1', name: 'Тяга <b>', video_url: 'https://vimeo.com/76979871' }, { error: 'Ошибка' });
  assert.match(ed, /data-video-edit="x1"/);
  assert.match(ed, /value="https:\/\/vimeo\.com\/76979871"/);
  assert.match(ed, /Тяга &lt;b&gt;/);
  assert.match(ed, /role="alert">Ошибка</);
});

test('templatePayloadFromDraftExercises: video_url only when filled; a bad link is refused with the exercise name', () => {
  const [a, b] = templatePayloadFromDraftExercises([
    { name: 'Тяга', exerciseId: 'e1', sets: '3', videoUrl: ' https://youtu.be/abcDEF12345 ' },
    { name: 'Жим', exerciseId: 'e2', sets: '3', videoUrl: '' }]);
  assert.equal(a.video_url, 'https://youtu.be/abcDEF12345');
  assert.equal('video_url' in b, false);
  assert.throws(() => templatePayloadFromDraftExercises([{ name: 'Тяга', exerciseId: 'e1', videoUrl: 'http://x.ru/v' }]), /https:\/\/.*«Тяга»/);
});

test('normalizeSessionDetail: the workout link and the catalogue link', () => {
  const d = normalizeSessionDetail(/** @type {any} */ ({ id: 's1', title: 'T', status: 'planned', client_id: 'c', trainer_id: 't',
    session_exercises: [{ id: 'se1', exercise_id: 'e1', name: 'Тяга', position: 1, video_url: null, exercises: { video_url: 'https://vimeo.com/76979871' }, session_sets: [] }] }));
  assert.equal(d?.exercises[0].video_url, null);
  assert.equal(d?.exercises[0].catalogue_video_url, 'https://vimeo.com/76979871');
});
