import { isDeepStrictEqual as same } from 'node:util';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { diskLinks } from './lantern-retreat-recovery.e2e.mjs';
import { closeEditor, draft, finalWords, liveWords, profile } from './lantern-retreat-choices.e2e.mjs';
import { failedDraft, renameBook, row } from './lantern-retreat-order-flow.mjs';
import {
  book, body, kept, rename, close, list, pageIds, chapterList, chapterRows, restoredPeer, newer, preview, verifyFiles,
  changes,
} from './lantern-retreat-order-support.mjs';

const visitOnly = 'Some stories are here for this visit only; keep the Save Crystal file.';

async function confirmQ(c, target, interrupted) {
  const { h, file, water, ridge, start } = c;
  await closeEditor(target);
  const q = await newer(h, file, water);
  h.expect(same(book(q).chapters, [water, ridge]) && body(q, water)?.id === water
    && body(q, water).updated > body(start, water).updated, 'Q is not newer on the original identity');
  await target.bringToFront();
  const before = await diskLinks(h, target);
  const count = (await changes(target)).length;
  const status = await preview(h, target, q, before, interrupted);
  const event = (await changes(target))[count];
  const copy = (text) => event?.chapters.find((ch) => ch.id !== water && ch.id !== ridge && ch.text === text)?.id;
  h.expect((interrupted
    ? status?.startsWith('Restored your progress and lists.') && status.includes(visitOnly)
    : status?.startsWith('Restored. Everything in the file was added') && !status.includes(visitOnly))
    && event?.type === (interrupted ? 'abort' : 'complete') && event.story
    && event.chapters.some((ch) => ch.id === water && ch.text === finalWords),
  'Restore first transaction lost the newer words on the original identity or reported the wrong outcome');
  return { before, event, displacedId: copy('Above water'), pendingId: copy(draft) };
}

function restoredSnapshot(c, event, before, restored, pendingId) {
  const { h, water, ridge, notes } = c;
  const displacedId = c.expected[1];
  const count = (text) => restored.stories.chapters.filter((ch) => ch.text === text).length;
  h.expect(event.type === 'complete' && same(event.story.chapters, c.expected)
    && same(book(restored).chapters, c.expected) && same(event.story, book(restored))
    && event.chapters.every((ch) => same(ch, body(restored, ch.id)))
    && book(restored).notes === notes && same(book(restored).drawings, Object.fromEntries(c.drawings))
    && body(restored, notes)?.text === body(before, notes)?.text
    && body(restored, water)?.text === finalWords && body(restored, displacedId)?.text === 'Above water'
    && body(restored, ridge)?.text === 'Above ridge' && !book(restored).drawings?.[displacedId]
    && count(draft) === (pendingId ? 1 : 0) && count('Above water') === 1 && count(finalWords) === 1
    && (!pendingId || body(restored, pendingId)?.text === draft && !book(restored).drawings?.[pendingId]),
  'Restore first snapshot lost a planned winner, original page or explicit drawing');
}

async function fresh(c, file, label) {
  await profile(c.h, async (tab) => {
    await bring(c.h, tab, file, 'transfer');
    c.verify(await diskLinks(c.h, tab));
    await verifyFiles(c.h, tab, c.verify, label);
  });
  await c.page.bringToFront();
}

export async function pendingRestore(c, interrupted) {
  const { h, page, peer, water, ridge } = c;
  await failedDraft(c);
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
  await row(c, page, water).click();
  const pending = page.getByRole('textbox', { name: 'Page, water', exact: true });
  await pending.waitFor();
  h.expect(await pending.inputValue() === draft && same(await liveWords(h, page, water), [draft]),
    'Restore started without the pending edit');
  const { before, event, displacedId, pendingId } = await confirmQ(c, page, interrupted);
  c.expected = [water, displacedId, pendingId, ridge];
  h.expect(displacedId && pendingId && same(event.story.chapters, c.expected),
    'Restore first transaction lost a planned chapter identity or version');
  c.names.set(displacedId, kept).set(pendingId, kept);
  c.words.set(water, finalWords).set(displacedId, 'Above water').set(pendingId, draft);
  const restored = await diskLinks(h, page);
  if (interrupted) return interruptedPending(c, before, restored);
  restoredSnapshot(c, event, before, restored, pendingId);
  await fresh(c, await verifyFiles(h, page, c.verify, 'restore-first'), 'restore-first-fresh');
  await chapterList(h, page, c.expected, c.names, water);
  await chapterRows(h, page, c.expected, c.names, c.words, water);
  await peer.close();
  await page.bringToFront();
  await pageIds(h, page, c.expected, c.names, c.active);
  await close(page);
}

async function interruptedPending(c, before, restored) {
  const { h, page, peer, water, ridge, notes } = c;
  h.expect(same(restored.stories, before.stories) && same(book(restored).chapters, [water, ridge])
    && body(restored, water)?.text === 'Above water'
    && !restored.stories.chapters.some((ch) => ch.text === draft || ch.text === finalWords),
  'interrupted Restore changed disk before recovery');
  await fresh(c, await verifyFiles(h, page, c.verify, 'restore-pending-memory'), 'restore-pending-fresh');
  await chapterList(h, page, c.expected, c.names, water);
  await chapterRows(h, page, c.expected, c.names, c.words, water);
  h.expect(same((await diskLinks(h, page)).stories, before.stories), 'reading the restored visit wrote to disk');
  await close(page);
  await page.evaluate(() => { window.interrupted = false; });
  c.wanted = rename;
  const count = (await changes(page)).length;
  await renameBook(c, page, c.wanted);
  const recovery = (await changes(page))[count];
  const keptId = (text) => recovery?.chapters.find((ch) => ch.id !== water && ch.id !== ridge && ch.text === text)?.id;
  const keptO = keptId('Above water'), keptB = keptId(draft);
  for (const id of c.expected.slice(1, 3)) {
    c.names.delete(id);
    c.words.delete(id);
  }
  c.expected = [water, keptO, keptB, ridge];
  c.names.set(keptO, kept).set(keptB, kept);
  c.words.set(keptO, 'Above water').set(keptB, draft);
  const recovered = await diskLinks(h, page);
  h.expect(recovery?.type === 'complete' && keptO && keptB && same(recovery.story.chapters, c.expected)
    && same(book(recovered).chapters, c.expected) && body(recovered, water)?.text === finalWords
    && body(recovered, ridge)?.text === 'Above ridge' && body(recovered, notes)?.text === body(before, notes)?.text
    && !book(recovered).drawings?.[keptO] && !book(recovered).drawings?.[keptB]
    && recovered.stories.chapters.filter((ch) => ch.text === draft).length === 1,
  'Restore recovery did not persist the in-memory Q and pending words');
  await closeEditor(page);
  await verifyFiles(h, page, c.verify, 'restore-pending-recovered');
  await page.reload();
  await h.reachHub(page);
  c.verify(await diskLinks(h, page));
  await verifyFiles(h, page, c.verify, 'restore-pending-cold');
  await peer.close();
}

export async function peerRestore(c) {
  const { h, peer, water, ridge } = c;
  const { before, event, displacedId } = await confirmQ(c, peer, false);
  const planned = [water, displacedId, ridge];
  h.expect(displacedId && same(event.story.chapters, planned) && !event.chapters.some((ch) => ch.text === draft),
    'Restore first transaction lost a planned chapter identity or version');
  c.expected = planned;
  c.names.set(displacedId, kept);
  c.words.set(water, finalWords).set(displacedId, 'Above water');
  restoredSnapshot(c, event, before, await diskLinks(h, peer));
  await restoredPeer(h, peer, c.expected, c.names, water, ridge, displacedId, c.verify);
}
