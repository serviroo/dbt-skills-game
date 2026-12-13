import { isDeepStrictEqual as same } from 'node:util';
import { button, otherTab } from './lantern-retreat.e2e.mjs';
import { lantern } from './lantern-retreat-crystal.e2e.mjs';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { diskLinks, signature, thumbnailInk } from './lantern-retreat-recovery.e2e.mjs';
import {
  closeEditor, draft, editor, finalWords, liveWords, profile, reflections, waitText,
} from './lantern-retreat-choices.e2e.mjs';
import { crystal } from './newer-save-safety.e2e.mjs';

import { peerRestore, pendingRestore, sameTabRestore } from './lantern-retreat-order-restore.mjs';
import * as s from './lantern-retreat-order-support.mjs';
const {
  book, body, title, kept, rename, saved, close, list, pages, pageIds, chapterList, chapterRows,
  freshPath, choose, original, observe, failNextChapterRead,
  failLocalEnumeration, restoreLocalEnumeration, denyStorageWrite, allowStorageWrite, changes,
  commits, mirrorRows, verifyFiles, holdOrder, downloadText, row, firstWrite, renameBook, removeAction, failedDraft,
} = s;

export async function order(h, mode) {
  const single = mode === 'drop-kept-original';
  const incoming = mode.startsWith('restore');
  const conflict = single || incoming || mode === 'move-kept';
  const continued = mode.startsWith('new-words');
  const reverse = mode === 'reverse';
  const remove = single || continued || ['remove', 'undo'].includes(mode);
  const move = !remove && !reverse && mode !== 'restore';
  const { file, blue, mint } = await original(h, single);
  const [water, ridge] = book(file).chapters;
  await profile(h, async (page, errors) => {
    await bring(h, page, file, 'start');
    await lantern(page);
    const box = await editor(page);
    const peer = await otherTab(h, page.context(), errors);
    await h.reachHub(peer);
    const other = await editor(peer);
    const initial = await diskLinks(h, peer);
    h.expect(book(initial).drawings[water] === mint.id && (single || book(initial).drawings[ridge] === blue.id),
      'wrong starting illustration owners');
    await observe(h, peer, mode === 'new-words-failed');
    await page.bringToFront();
    await observe(h, page, !continued);
    if (conflict) {
      await box.fill(draft);
      await page.locator('.st-state.is-off').waitFor();
      await choose(h, page, blue, true);
      const [b, art] = await changes(page);
      h.expect(b.type === 'abort' && b.chapters[0].text === draft && art.type === 'abort'
        && art.story.drawings[water] === blue.id && same((await diskLinks(h, peer)).stories, initial.stories),
      'B and blue did not fail before D');
      await peer.bringToFront();
      await other.fill(reflections);
      await waitText(h, peer, water, reflections);
      await page.bringToFront();
    }
    const before = await diskLinks(h, peer);
    if (conflict) {
      const [d] = await commits(peer);
      h.expect(d.chapters[0].id === water && d.chapters[0].text === reflections
        && same(d.chapters[0], body(before, water)) && d.story.drawings[water] === mint.id
        && same(await liveWords(h, page, water), [draft]), 'D replaced the pending words or changed the picture');
    }
    const names = ['water', ...(conflict ? [kept] : []), ...(single ? [] : ['ridge'])];
    const current = conflict ? kept : 'water';
    if (reverse) {
      await title(page).fill(rename);
      await title(page).press('Enter');
      await page.locator('.st-state.is-off').waitFor();
    }
    await list(page);
    await pages(h, page, names, current);
    if (remove) {
      await button(page, 'Remove water').click();
      await button(page, 'Remove water').waitFor({ state: 'detached' });
      names.shift();
      await pages(h, page, names, names[0]);
      if (mode === 'undo') {
        await button(page.locator('.dq-toast'), 'Undo').click();
        await button(page, 'Remove water').waitFor();
        names.unshift('water');
      }
    } else if (move) {
      await button(page, 'Move ' + names[1] + ' up').click();
      await page.locator('.st-chrow:first-child .st-chrow-t', { hasText: names[1] }).waitFor();
      [names[0], names[1]] = [names[1], names[0]];
    }
    const active = remove && !single ? 'ridge' : current;
    await pages(h, page, names, active);
    await close(page);
    const attempts = await changes(page);
    let copy = conflict && attempts.at(-1).story.chapters.find((id) => !book(file).chapters.includes(id));
    const ids = { water, ridge, [kept]: copy };
    const expected = names.map((name) => ids[name]);
    const field = page.getByRole('textbox', { name: 'Page, ' + active, exact: true });
    h.expect(await field.inputValue() === (conflict ? draft : 'Above ' + active), 'active editor changed');
    if (!continued) {
      await page.locator('.st-state.is-off').waitFor();
      h.expect(attempts.every((e) => e.type === 'abort') && same((await diskLinks(h, peer)).stories, before.stories)
        && (!move && !remove || same(attempts.at(-1).story.chapters, expected)), 'wrong interrupted operation');
    }
    let wanted = reverse ? rename : book(file).title;
    if (incoming) {
      await closeEditor(page);
      const waiting = await crystal(h, page, 'waiting');
      if (!move) copy = expected[1] = book(waiting).chapters[1];
      h.expect(copy && same(book(waiting).chapters, expected) && body(waiting, copy).text === draft
        && book(waiting).drawings[copy] === blue.id, 'lost provisional identity before Restore');
      const q = await newer(h, file, water);
      const d = body(before, water), b = attempts[0].chapters[0];
      h.expect(body(q, water).updated > Math.max(b.updated, d.updated) && body(q, water).text === finalWords
        && d.text === reflections && !body(q, copy) && same(book(q).chapters, [water, ridge]),
      'Q did not come after B and D independently');
      await page.bringToFront();
      await preview(h, page, q, before);
    } else if (continued) {
      h.expect(same(book(await diskLinks(h, peer)).chapters, [ridge]), 'removal did not commit first');
      await peer.bringToFront();
      await other.fill(finalWords);
      if (mode === 'new-words-failed') {
        await peer.locator('.st-state.is-off').waitFor();
        h.expect(same(await liveWords(h, peer, water), [finalWords]), 'missing new words before recovery');
        await peer.evaluate(() => { window.interrupted = false; });
        wanted = rename;
        await title(peer).fill(wanted);
        await title(peer).press('Enter');
      }
      await waitText(h, peer, water, finalWords);
      await saved(peer);
      expected.push(water);
    } else {
      if (reverse) {
        await peer.bringToFront();
        await list(peer);
        await button(peer, 'Move ridge up').click();
        await peer.locator('.st-chrow:first-child .st-chrow-t', { hasText: 'ridge' }).waitFor();
        expected.reverse();
        names.reverse();
        const [e] = await commits(peer);
        h.expect(e.story.title === book(file).title && same(e.story.chapters, expected), 'peer changed the title');
      } else if (mode !== 'no-rename') {
        await peer.bringToFront();
        wanted = rename;
        await title(peer).fill(wanted);
        await title(peer).press('Enter');
        await h.poll(peer, () => diskLinks(h, peer), (f) => book(f).title === wanted, 'missing peer rename');
        const latest = await diskLinks(h, peer), e = (await commits(peer)).at(-1);
        h.expect(e.story.title === wanted && !e.chapters.length && e.story.updated > attempts.at(-1).story.updated
          && same(e.story.chapters, book(file).chapters) && same(e.story.drawings, book(before).drawings)
          && same(latest.stories.chapters, before.stories.chapters), 'rename also changed pages or order');
        if (mode === 'addition') {
          await list(peer);
          await button(peer, 'New chapter').click();
          const extra = peer.getByRole('textbox', { name: 'Page, Chapter 3' });
          await extra.fill('Clouds');
          const added = book(await diskLinks(h, peer)).chapters[2];
          await waitText(h, peer, added, 'Clouds');
          expected.push(added);
          names.push('Chapter 3');
        }
      }
      await page.bringToFront();
      if (mode !== 'direct') {
        await list(page);
        await pages(h, page, names, active);
        await close(page);
        h.expect(await title(page).inputValue() === wanted, 'wrong title before recovery');
      }
      h.expect(!(await commits(page)).length && await field.inputValue() === (conflict ? draft : 'Above ' + active),
        'lost editor before recovery');
      await page.evaluate(() => { window.interrupted = false; });
      await field.fill(finalWords);
      await waitText(h, page, ids[active], finalWords);
      await saved(page);
      h.expect(await title(page).inputValue() === wanted, 'title changed on recovery');
    }
    const writer = continued ? peer : page;
    const first = (await commits(writer))[0];
    const disk = await diskLinks(h, writer);
    for (const id of new Set([water, ...expected])) {
      h.expect(!(await liveWords(h, writer, id)).length, 'a recovery mirror survived its commit');
    }
    if (incoming) {
      const displaced = first.chapters.find((c) => c.text === reflections);
      h.expect(displaced && displaced.id !== copy && displaced.id !== water, 'D was not kept independently');
      expected.splice(expected.indexOf(water) + 1, 0, displaced.id);
    }
    const words = new Map(before.stories.chapters.map((c) => [c.id, c.text]));
    if (conflict) words.set(copy, draft);
    if (incoming) words.set(expected[expected.indexOf(water) + 1], reflections);
    if (mode === 'addition') words.set(expected.at(-1), 'Clouds');
    words.set(incoming || continued ? water : ids[active], finalWords);
    const drawings = { ...book(file).drawings };
    if (conflict) drawings[copy] = blue.id;
    const verify = (f) => {
      const s = book(f);
      h.expect(!f.incomplete && s.title === wanted && same(s.chapters, expected)
        && new Set(s.chapters).size === expected.length && same(s.drawings, drawings)
        && s.notes === book(file).notes && f.stories.chapters.length === words.size
        && [...words].every(([id, text]) => body(f, id)?.text === text && body(f, id).story === s.id)
        && [blue, mint].every((m) => same(f.art.find((a) => a.id === m.id)?.strokes, m.strokes)),
      'wrong title, membership, owner, ink or words');
    };
    h.expect(same(first.story, book(disk)) && first.chapters.every((c) => same(body(disk, c.id), c))
      && first.chapters.some((c) => c.text === finalWords), 'first transaction differed from disk');
    verify(disk);
    await peer.close();
    await page.bringToFront();
    if (!incoming) await closeEditor(page);
    const actual = await verifyFiles(h, page, verify, 'first');
    await page.reload();
    await h.reachHub(page);
    verify(await diskLinks(h, page));
    await verifyFiles(h, page, verify, 'cold');
    await profile(h, async (fresh) => {
      await bring(h, fresh, actual, 'transfer');
      verify(await diskLinks(h, fresh));
      await verifyFiles(h, fresh, verify, 'fresh');
      if (incoming) {
        await editor(fresh);
        await list(fresh);
        await fresh.locator('.st-chrow-b').nth(expected.indexOf(copy)).click();
        const next = fresh.getByRole('textbox', { name: 'Page, ' + kept, exact: true });
        h.expect(await next.inputValue() === draft, 'the chosen copy opened the wrong version');
        await next.fill(reflections);
        await waitText(h, fresh, copy, reflections);
        await saved(fresh);
        words.set(copy, reflections);
        verify(await diskLinks(h, fresh));
        await closeEditor(fresh);
        await verifyFiles(h, fresh, verify, 'equal-words');
      }
    });
  });
}

const PEER_REMOVED = ['move', 'move-undo', 'move-undo-revert', 'move-undo-recover', 'ridge', 'water', 'undo'];
const again = 'Below the bridge';

export async function returning(h, mode) {
  const { file, blue, mint } = await original(h, false);
  if (mode === 'discard-peer-edit-failed') {
    await profile(h, async (page, errors) => {
      const c = await opening(h, page, errors, mode, { file, blue, mint });
      await afterRemoval(c, mode);
      await settle(c, mode);
      await closing(c, mode);
    });
  }
  if (mode === 'restore-pending' || mode === 'restore') {
    await profile(h, async (page, errors) => {
      const c = await opening(h, page, errors, mode, { file, blue, mint });
      await (mode === 'restore' ? sameTabRestore(c) : pendingRestore(c, true));
    });
  }
  await profile(h, async (page, errors) => {
    const c = await opening(h, page, errors, mode, { file, blue, mint });
    if (mode.startsWith('stale-remove')) return staleRemove(c, mode);
    if (mode.startsWith('discard-live') || mode === 'discard-cold') return discarded(c, mode);
    if (mode.startsWith('title')) {
      await titleDownload(c, mode);
      return closing(c, mode);
    }
    if (mode.startsWith('plain-undo')) await plainUndo(c, mode);
    else if (mode === 'restore-pending') await pendingRestore(c, false);
    else if (mode.startsWith('overlap')) await overlapMove(c, mode);
    else if (PEER_REMOVED.includes(mode)) await peerRemoval(c, mode);
    else if (!await afterRemoval(c, mode, mode === 'discard-peer-edit-failed')) return;
    await settle(c, mode);
    await closing(c, mode);
  });
}

async function opening(h, page, errors, mode, { file, blue, mint }) {
  const [water, ridge] = book(file).chapters;
  const notes = book(file).notes;
  await bring(h, page, file, 'start');
  await lantern(page);
  if (mode.startsWith('title')) {
    await (await editor(page, true)).fill('Beyond the bridge');
    await waitText(h, page, notes, 'Beyond the bridge');
    await closeEditor(page);
  }
  const box = await editor(page);
  const peer = await otherTab(h, page.context(), errors);
  await h.reachHub(peer);
  const other = await editor(peer);
  const start = await diskLinks(h, peer);
  const c = {
    h, page, peer, box, other, start, file, blue, mint, water, ridge, notes,
    drawings: new Map([[water, mint.id], [ridge, blue.id]]),
    words: new Map(start.stories.chapters.map((chapter) => [chapter.id, chapter.text])),
    names: new Map([[water, 'water'], [ridge, 'ridge']]),
    expected: [water, ridge], active: water, wanted: book(file).title, failedRevision: undefined,
  };
  c.verify = (f) => {
    const s = book(f);
    h.expect(!f.incomplete && s.title === c.wanted && same(s.chapters, c.expected) && s.notes === notes
      && f.stories.chapters.length === c.words.size && same(s.drawings, Object.fromEntries(c.drawings))
      && [...c.words].every(([id, text]) => body(f, id)?.text === text && body(f, id).story === s.id)
      && [blue, mint].every((m) => same(f.art.find((a) => a.id === m.id)?.strokes, m.strokes)),
    'wrong accessible chapters, retained bodies, title or drawings');
  };
  await observe(h, peer, false);
  await page.bringToFront();
  await observe(h, page, !mode.startsWith('title'));
  return c;
}

async function listBecomes(c, tab, ids, current) {
  const shown = ids.map((id) => c.names.get(id));
  await c.h.poll(tab, () => tab.locator('.st-chrow-t').allTextContents(), (texts) => same(texts, shown),
    'the list did not change to the expected rows');
  await pageIds(c.h, tab, ids, c.names, current);
}

async function revisitWater(c, revert) {
  const { h, page, water, ridge } = c;
  await row(c, page, water).click();
  const field = page.getByRole('textbox', { name: 'Page, water', exact: true });
  await field.waitFor();
  if (revert) {
    const before = (await changes(page)).length, disk = await diskLinks(h, page);
    await field.fill('Above water');
    const write = await firstWrite(c, page, before, 'revert did not finish its first transaction');
    const after = await diskLinks(h, page);
    h.expect(write.type === 'abort' && write.story.id === book(c.start).id && same(write.story.chapters, c.expected)
      && write.chapters.some((ch) => ch.id === water && ch.text === 'Above water' && ch.rev !== c.failedRevision)
      && same(after.stories, disk.stories), 'revert was not its own interrupted write');
    c.words.set(water, 'Above water');
  } else h.expect(await field.inputValue() === draft, 'Undo lost the interrupted words');
  await list(page);
  await row(c, page, ridge).click();
  await page.getByRole('textbox', { name: 'Page, ridge', exact: true }).waitFor();
  c.active = ridge;
  await list(page);
}

async function titleDownload(c, mode) {
  const { h, page, peer } = c;
  await peer.bringToFront();
  await renameBook(c, peer, rename);
  const [edit] = await commits(peer);
  h.expect(!edit.chapters.length && same(edit.story.chapters, c.expected), 'peer also edited chapters');
  await page.bringToFront();
  c.wanted = rename;
  if (mode === 'title-local') {
    c.wanted = 'The sky above';
    await renameBook(c, page, c.wanted);
  }
  h.expect((await changes(page)).length === Number(mode === 'title-local'), 'unexpected local save');
  await downloadText(h, page, c.wanted, [
    ['water', 'Above water'], ['ridge', 'Above ridge'], ['Notes for this story', 'Beyond the bridge'],
  ]);
}

async function peerRemoval(c, mode) {
  const { h, page, peer, water, ridge } = c;
  await peer.bringToFront();
  await list(peer);
  await removeAction(c, peer, 'water');
  h.expect(same((await commits(peer))[0].story.chapters, [ridge]), 'removal did not land first');
  const removed = await diskLinks(h, peer);
  h.expect(same(book(removed).chapters, [ridge]) && body(removed, water)?.text === 'Above water'
    && same(await peer.locator('.st-chrow-t').allTextContents(), ['ridge']),
  'the peer removal did not keep O off the list');
  await page.bringToFront();
  await failedDraft(c, false, { start: removed });
  c.expected = [ridge, water];
  c.words.set(water, draft);
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
  if (mode === 'undo') await unlistedUndo(c);
  else if (mode === 'ridge' || mode === 'water') await unlistedRemoval(c, mode);
  else await movedReturn(c, mode);
  const attempts = await changes(page);
  const recovered = mode === 'move-undo-recover' || mode === 'undo';
  const live = mode === 'move-undo-revert' ? 'Above water' : draft;
  const disk = await diskLinks(h, page);
  const result = attempts.at(-1);
  h.expect(attempts.filter((e) => e.type === 'abort').length >= 2
    && result.type === (recovered ? 'complete' : 'abort') && same(result.story.chapters, c.expected)
    && (!recovered || body(disk, water)?.text === live)
    && same(await liveWords(h, page, water), recovered ? [] : [live])
    && same(book(disk).chapters, recovered ? c.expected : [ridge]), 'wrong failed chapter action');
  await pageIds(h, page, c.expected, c.names, c.active);
  await close(page);
}

async function movedReturn(c, mode) {
  const { h, page, water, ridge } = c;
  const beforeMove = (await changes(page)).length;
  await button(page, 'Move water up').click();
  await page.locator('.st-chrow:first-child.is-cur').waitFor();
  const move = await firstWrite(c, page, beforeMove, 'Move did not finish its first transaction');
  const moveDisk = await diskLinks(h, page);
  h.expect(move.type === 'abort' && same(move.story.chapters, [water, ridge])
    && same(book(moveDisk).chapters, [ridge]) && body(moveDisk, water)?.text === 'Above water',
  'interrupted Move changed the durable order or version');
  c.expected = [water, ridge];
  await pageIds(h, page, c.expected, c.names, water);
  if (mode === 'move') return;
  const beforeRemove = (await changes(page)).length;
  await removeAction(c, page, 'water');
  const removal = await firstWrite(c, page, beforeRemove, 'Remove did not finish its first transaction');
  const removalDisk = await diskLinks(h, page);
  h.expect(removal.type === 'abort' && same(removal.story.chapters, [ridge])
    && same(book(removalDisk).chapters, [ridge]) && body(removalDisk, water)?.text === 'Above water',
  'interrupted Remove changed the durable order or version');
  c.expected = [ridge];
  c.active = ridge;
  await pageIds(h, page, c.expected, c.names, ridge);
  const recover = mode === 'move-undo-recover';
  const beforeUndo = (await changes(page)).length;
  if (recover) await page.evaluate(() => { window.interrupted = false; });
  await button(page.locator('.dq-toast'), 'Undo').click();
  const undo = await firstWrite(c, page, beforeUndo, 'Undo did not finish its first transaction');
  const undoDisk = await diskLinks(h, page);
  const undoMirrors = await mirrorRows(page, water, draft);
  h.expect(undo.type === (recover ? 'complete' : 'abort') && same(undo.story.chapters, [water, ridge])
    && same(book(undoDisk).chapters, recover ? [water, ridge] : [ridge])
    && body(undoDisk, water)?.text === (recover ? draft : 'Above water')
    && (recover ? !undoMirrors.length : undoMirrors.length === 1
      && undoMirrors[0].bases.at(-1) === c.failedRevision && undoMirrors[0].t?.[0] === '~'),
  'Undo did not preserve the current page identity and version');
  await listBecomes(c, page, [water, ridge], ridge);
  c.expected = [water, ridge];
  if (mode === 'move-undo-revert') await revisitWater(c, true);
}

async function unlistedRemoval(c, mode) {
  const { h, page, water, ridge } = c;
  c.active = mode === 'water' ? ridge : water;
  const before = (await changes(page)).length;
  const beforeDisk = await diskLinks(h, page);
  await removeAction(c, page, mode);
  const removal = await firstWrite(c, page, before, 'Remove did not finish its first transaction');
  const afterDisk = await diskLinks(h, page);
  h.expect(removal.type === 'abort' && same(removal.story.chapters, [c.active])
    && same(afterDisk.stories, beforeDisk.stories), 'interrupted Remove changed the durable story or page version');
  c.expected = [c.active];
  await pageIds(h, page, c.expected, c.names, c.active);
  h.expect(await button(page, 'Remove ' + c.names.get(c.active)).isDisabled(), 'last chapter can be removed');
}

async function unlistedUndo(c) {
  const { h, page, water, ridge } = c;
  c.active = ridge;
  await failLocalEnumeration(page);
  for (const durable of [false, true]) {
    const beforeRemove = (await changes(page)).length;
    const beforeDisk = await diskLinks(h, page);
    await removeAction(c, page, 'water');
    const removal = await firstWrite(c, page, beforeRemove, 'Remove did not finish its first transaction');
    h.expect(removal.type === 'abort' && same(removal.story.chapters, [ridge])
      && same((await diskLinks(h, page)).stories, beforeDisk.stories),
    'Remove changed the durable story when storage enumeration failed');
    c.expected = [ridge];
    await pageIds(h, page, c.expected, c.names, ridge);
    h.expect(await button(page, 'Remove ridge').isDisabled(), 'last chapter can be removed');
    if (durable) await page.evaluate(() => { window.interrupted = false; });
    const beforeUndo = (await changes(page)).length;
    await button(page.locator('.dq-toast'), 'Undo').click();
    const undo = await firstWrite(c, page, beforeUndo, 'Undo did not finish its first transaction');
    await listBecomes(c, page, [ridge, water], ridge);
    const undoDisk = await diskLinks(h, page);
    const mirrors = await mirrorRows(page, water, draft);
    h.expect(undo.type === (durable ? 'complete' : 'abort') && same(undo.story.chapters, [ridge, water])
      && same(book(undoDisk).chapters, durable ? [ridge, water] : [ridge])
      && body(undoDisk, water)?.text === (durable ? draft : 'Above water')
      && (durable ? !mirrors.length : mirrors.length === 1 && mirrors[0].t?.[0] === '~'
        && mirrors[0].bases.at(-1) === c.failedRevision),
    'Undo lost the exact page or its live words under failing enumeration');
    c.expected = [ridge, water];
  }
  await restoreLocalEnumeration(page);
}

async function plainUndo(c, mode) {
  const { h, page, water, ridge } = c;
  const recover = mode === 'plain-undo-recover';
  await failedDraft(c);
  c.words.set(water, draft);
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
  const beforeRemove = (await changes(page)).length;
  await removeAction(c, page, 'water');
  const removal = await firstWrite(c, page, beforeRemove, 'Remove did not finish its first transaction');
  h.expect(removal.type === 'abort' && same(removal.story.chapters, [ridge])
    && same((await diskLinks(h, page)).stories, c.start.stories), 'interrupted Remove changed the durable story');
  c.expected = [ridge];
  c.active = ridge;
  await pageIds(h, page, c.expected, c.names, ridge);
  if (recover) {
    const before = (await changes(page)).length;
    await page.evaluate(() => { window.interrupted = false; });
    await close(page);
    c.wanted = 'A keeps the place';
    await renameBook(c, page, c.wanted);
    const recovery = (await changes(page))[before];
    const recoveredDisk = await diskLinks(h, page);
    h.expect(recovery?.type === 'complete' && same(recovery.story.chapters, [ridge])
      && recovery.chapters.some((ch) => ch.id === water && ch.text === draft)
      && same(book(recoveredDisk).chapters, [ridge]) && body(recoveredDisk, water)?.text === draft
      && !(await liveWords(h, page, water)).length,
    'recovery did not keep the removed words off the list');
  }
  const beforeUndo = (await changes(page)).length;
  await button(page.locator('.dq-toast'), 'Undo').click();
  const undo = await firstWrite(c, page, beforeUndo, 'Undo did not finish its first transaction');
  const undoDisk = await diskLinks(h, page);
  if (recover) {
    h.expect(undo.type === 'complete' && same(undo.story.chapters, [water, ridge])
      && same(book(undoDisk).chapters, [water, ridge]) && body(undoDisk, water)?.text === draft
      && !(await liveWords(h, page, water)).length, 'successful Undo kept its recovery mirror');
  } else {
    const mirrors = await mirrorRows(page, water, draft);
    h.expect(undo.type === 'abort' && same(undo.story.chapters, [water, ridge])
      && same(book(undoDisk).chapters, [water, ridge]) && body(undoDisk, water)?.text === 'Above water'
      && mirrors.length === 1 && mirrors[0].bases.at(-1) === c.failedRevision && mirrors[0].t?.[0] === '~',
    'interrupted Undo did not reinstate the live revision in memory');
  }
  c.expected = [water, ridge];
  if (recover) await list(page);
  await listBecomes(c, page, c.expected, ridge);
  await revisitWater(c, mode === 'plain-undo-revert');
  await pageIds(h, page, c.expected, c.names, c.active);
  await close(page);
}

async function overlapMove(c, mode) {
  const { h, page, peer, water, ridge } = c;
  await failedDraft(c);
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
  await page.evaluate(() => { window.interrupted = false; });
  await holdOrder(h, page);
  await peer.bringToFront();
  await peerEdit(c, mode);
  await peer.close();
  await page.bringToFront();
  let observed;
  if (mode === 'overlap-refresh') {
    await button(page, 'Rename ridge').click();
    await page.locator('.st-rename').press('Escape');
    await button(page, 'Rename ' + kept).waitFor();
    const reads = await page.evaluate(() => window.pageReads);
    observed = reads.find((r) => ![water, ridge, c.notes].includes(r.id) && r.text === undefined)?.id;
    if (observed) c.names.set(observed, kept);
    await pageIds(h, page, [water, observed, ridge], c.names, observed);
    h.expect(observed && reads.some((r) => r.id === water && r.text === reflections)
      && same(await liveWords(h, page, water), [draft]) && (await changes(page)).length === 1,
    'refresh missed the rival or saved early');
  }
  const beforeMove = (await changes(page)).length;
  await page.evaluate(() => window.releaseOrder());
  await page.locator('.st-chrow:first-child .st-chrow-t', { hasText: 'ridge' }).waitFor();
  const move = (await changes(page)).slice(beforeMove).find((event) =>
    event.type === 'complete' || event.type === 'abort');
  const copy = move?.chapters.find((chapter) => chapter.text === draft);
  h.expect(move?.type === 'complete' && copy && (!observed || observed === copy.id),
    'kept identity changed during Move');
  c.names.set(copy.id, kept);
  c.words.set(copy.id, draft);
  c.expected = [ridge, water, copy.id];
  c.active = copy.id;
  await pageIds(h, page, c.expected, c.names, c.active);
  await close(page);
}

async function deniedRemoval(c) {
  const { h, page, peer, water, ridge } = c;
  const [live] = await mirrorRows(page, water, draft);
  const raw = await page.evaluate((key) => localStorage.getItem(key), live.key);
  const before = (await changes(page)).length;
  await denyStorageWrite(page, live.key);
  await button(page, 'Remove water').click();
  await page.getByText('The chapter could not be removed. Try again.', { exact: true }).waitFor();
  const attempt = (await changes(page)).slice(before);
  h.expect(attempt.length === 1 && attempt[0].type === 'abort' && same(attempt[0].story.chapters, [ridge])
    && await page.evaluate((key) => localStorage.getItem(key), live.key) === raw
    && same((await diskLinks(h, page)).stories, c.start.stories)
    && !await page.locator('.dq-toast').getByRole('button', { name: 'Undo' }).count(),
  'a denied mirror write completed the removal or changed the saved words');
  await allowStorageWrite(page);
  await list(page);
  await pageIds(h, page, [water, ridge], c.names, water);
  await peer.bringToFront();
  await closeEditor(peer);
  const backup = await crystal(h, peer, 'denied-first');
  h.expect(same(book(backup).chapters, [water, ridge]) && body(backup, water)?.text === draft
    && backup.stories.chapters.filter((chapter) => chapter.text === draft).length === 1,
  'the other tab first backup lost or doubled the pending words');
  await page.bringToFront();
}

async function removeWater(c, mode) {
  const { h, page, water, ridge } = c;
  const durable = mode.startsWith('backup');
  if (durable) await page.evaluate(() => { window.interrupted = false; });
  const before = (await changes(page)).length;
  if (mode.startsWith('read-failure')) {
    await failNextChapterRead(page, water);
    await button(page, 'Remove water').click();
    await listBecomes(c, page, [ridge], ridge);
    await button(page.locator('.dq-toast'), 'Undo').waitFor();
    const trace = await page.evaluate(({ chapter, owner }) => {
      const { readFailure: failure, readFailureStart: start, reads } = window;
      return { failure, failed: reads[failure?.index], owner: reads.slice(start, failure?.index)
        .find((r) => r.store === 'stories' && r.state === 'success' && r.story?.id === owner
          && r.story.chapters.includes(chapter)) };
    }, { chapter: water, owner: book(c.start).id });
    h.expect(trace.failure?.id === water && trace.failure.aborted && trace.failed?.store === 'chapters'
      && trace.failed.key === water && trace.failed.mode === 'readonly' && trace.failed.state === 'error'
      && trace.failed.error === 'AbortError' && trace.owner && trace.owner.order < trace.failed.order,
    'Remove skipped successful owner-list validation before its failed chapter read');
  } else await removeAction(c, page, 'water');
  await pageIds(h, page, [ridge], c.names, ridge);
  const removal = await firstWrite(c, page, before, 'Remove did not finish its first transaction');
  const disk = await diskLinks(h, page);
  h.expect(removal.story.id === book(c.start).id && same(removal.story.chapters, [ridge])
    && (durable ? removal.type === 'complete' && same(book(disk).chapters, [ridge])
      : removal.type === 'abort' && same(disk.stories, c.start.stories) && body(disk, water)?.text === 'Above water'),
  durable ? 'removal did not land' : 'removal did not succeed in memory with storage still interrupted');
  c.expected = [ridge];
  c.active = ridge;
  if (!durable) await close(page);
}

async function reopenedDraft(c) {
  const { h, page, water, ridge } = c;
  await list(page);
  await row(c, page, ridge).click();
  await page.getByRole('textbox', { name: 'Page, ridge', exact: true }).waitFor();
  await list(page);
  await row(c, page, water).click();
  const field = page.getByRole('textbox', { name: 'Page, water', exact: true });
  await field.waitFor();
  h.expect(await field.inputValue() === draft, 'reopening lost the pending words');
  await failedDraft(c, true, { text: again, origin: c.failedRevision });
  h.expect(!(await mirrorRows(page, water, draft)).length, 'the reopened edit kept the earlier mirror');
}

async function afterRemoval(c, mode, reopen = false) {
  const { h, page, peer, water } = c;
  if (mode.startsWith('discard')) await failedDraft(c, /^discard-peer(-again|$)/.test(mode));
  if (reopen) await reopenedDraft(c);
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
  if (mode === 'discard') await deniedRemoval(c);
  await removeWater(c, mode);
  if (mode.startsWith('backup')) return firstBackup(c, mode);
  await peer.bringToFront();
  if (mode === 'discard-ridge') return peerRidge(c);
  if (mode === 'restore' || mode.startsWith('discard-restore-edit-')) await peerRestore(c);
  else if (mode === 'read-failure-title') await peerTitle(c);
  else if (mode === 'discard') c.words.set(water, draft);
  else await peerEdit(c, mode);
  if (!mode.includes('-twice')) await peer.close();
  await page.bringToFront();
  if (mode === 'peer') return true;
  await list(page);
  await pageIds(h, page, c.expected, c.names, c.active);
  if (/-edit-/.test(mode)) await continueWater(c, mode);
  if (/-again|-twice/.test(mode)) await removeAgain(c, mode);
  await close(page);
  return true;
}

async function staleRemove(c, mode) {
  const { h, page, peer, water, ridge } = c;
  const pending = mode.endsWith('-pending') && await failedDraft(c);
  await list(page);
  const stale = await button(page, 'Remove water').elementHandle();
  h.expect(await c.box.inputValue() === (pending ? draft : 'Above water'), 'the sheet showed another version');
  await peer.bringToFront();
  await peerEdit(c, 'stale-remove');
  await page.bringToFront();
  await page.evaluate(() => { window.interrupted = false; });
  const before = (await changes(page)).length;
  await stale.click();
  await stale.waitForElementState('hidden');
  if (pending) {
    const removal = await firstWrite(c, page, before, 'Remove did not finish its first transaction');
    const copy = removal.chapters.find((chapter) => chapter.text === draft)?.id;
    h.expect(removal.type === 'complete' && copy && copy !== water && same(removal.story.chapters, [water, ridge])
      && body(await diskLinks(h, page), water)?.text === reflections, 'a stale Remove missed the shown draft');
    c.names.set(copy, kept); c.words.set(copy, draft);
    c.expected = [water, copy, ridge];
    await undo(c, 'complete', water);
  } else await pageIds(h, page, [water, ridge], c.names, water);
  h.expect(pending || !(await changes(page)).length && !await page.locator('.dq-toast').count()
    && body(await diskLinks(h, page), water)?.text === reflections, 'a stale list removed unseen words');
  await close(page);
  return closing(c, mode);
}

async function undo(c, type, current) {
  const before = (await changes(c.page)).length;
  await button(c.page.locator('.dq-toast'), 'Undo').click();
  const write = await firstWrite(c, c.page, before, 'Undo did not finish its first transaction');
  await listBecomes(c, c.page, c.expected, current);
  c.h.expect(write.type === type && same(write.story.chapters, c.expected), 'Undo lost a chapter position');
}

async function removeAgain(c, mode) {
  const { h, page, peer, water, ridge } = c;
  const continued = c.words.get(water);
  if (mode.includes('-twice')) {
    await removeAction(c, page, 'water');
    await close(peer);
    await s.peerWrite(c, reflections + ' The tide turned.', 'complete');
    await peer.close();
    await close(page);
    await list(page);
    await listBecomes(c, page, [water, ridge], ridge);
  }
  await removeAction(c, page, 'water');
  await listBecomes(c, page, c.expected = [ridge], c.active = ridge);
  if (!mode.endsWith('-undo')) return;
  c.expected = [water, ridge];
  await undo(c, 'abort', ridge);
  const retired = await Promise.all([draft, continued].map((text) => mirrorRows(page, water, text)));
  h.expect(retired.flat().every((l) => l.t?.[0] === '!'), 'Undo revived an earlier removal');
}

async function discarded(c, mode) {
  const { h, page, peer, water, ridge } = c;
  if (mode === 'discard-live-first') await s.peerWrite(c, reflections, 'abort');
  await page.bringToFront();
  await failedDraft(c);
  await list(page);
  await removeAction(c, page, 'water');
  if (mode === 'discard-live') await s.peerWrite(c, reflections, 'abort');
  const slots = [...await mirrorRows(page, water, draft), ...await mirrorRows(page, water, reflections)];
  h.expect(same(slots.map((live) => live.t?.[0]), mode === 'discard-cold' ? ['!'] : ['!', '~'])
    && !(await commits(page)).length && !(await commits(peer)).length, 'a slot was missing or saved early');
  if (mode === 'discard-cold') {
    await page.reload();
    await h.reachHub(page);
    h.expect((await mirrorRows(page, water, draft))[0]?.t?.[0] === '!', 'the slot left before the first file');
    await verifyFiles(h, page, c.verify, 'discard-cold-first');
    await s.firstEditor(page);
    await h.poll(page, () => mirrorRows(page, water, draft), (rows) => !rows.length, 'a closed load kept its slot');
    await renameBook(c, page, c.wanted = rename);
    return closing(c, mode);
  }
  await pageIds(h, page, [ridge], c.names, ridge);
  await peer.bringToFront();
  await closeEditor(peer);
  await transfer(c, await verifyFiles(h, peer, c.verify, mode + '-peer-first'));
}

const transfer = (c, file) => profile(c.h, async (fresh) => {
  await bring(c.h, fresh, file, 'transfer');
  await freshPath(c.h, fresh, c.verify, c.expected, c.names, 'transfer', true);
  await fresh.reload();
  await c.h.reachHub(fresh);
  await freshPath(c.h, fresh, c.verify, c.expected, c.names, 'cold');
});

async function peerRidge(c) {
  const { h, peer, water } = c;
  await list(peer);
  await removeAction(c, peer, 'ridge');
  c.expected = [water];
  h.expect(await button(peer, 'Remove water').isDisabled(), 'the last chapter can be removed');
  await close(peer);
  await closeEditor(peer);
  const file = await verifyFiles(h, peer, c.verify, 'discard-ridge-peer-first');
  h.expect(same((await commits(peer)).at(-1)?.story.chapters, [water])
    && !file.stories.chapters.some((chapter) => chapter.text === draft),
  'the peer first file lost Water or listed the discarded words');
  await transfer(c, file);
}

async function peerEdit(c, mode) {
  const { h, peer, water, ridge } = c;
  const peerList = [water, ridge];
  const different = mode === 'other';
  const id = different ? ridge : water, still = different ? water : ridge;
  if (different) {
    await list(peer);
    await row(c, peer, ridge, peerList).click();
  }
  const field = different ? peer.getByRole('textbox', { name: 'Page, ridge', exact: true }) : c.other;
  await field.waitFor();
  const before = (await changes(peer)).length;
  await field.fill(reflections);
  await waitText(h, peer, id, reflections);
  const d = await firstWrite(c, peer, before, 'peer edit did not finish its first transaction');
  h.expect(d.type === 'complete' && d.story.rev === book(c.start).rev && d.chapters[0].text === reflections
    && d.chapters[0].id === id, 'peer edit changed the order revision');
  const peerDisk = await diskLinks(h, peer);
  h.expect(same(book(peerDisk).chapters, peerList) && body(peerDisk, id)?.text === reflections
    && body(peerDisk, still)?.text === body(c.start, still).text && body(peerDisk, water)?.id === water
    && d.story.id === book(peerDisk).id && same(d.story.chapters, peerList)
    && book(peerDisk).notes === c.notes && same(book(peerDisk).drawings, Object.fromEntries(c.drawings))
    && !d.chapters.some((chapter) => chapter.text === draft),
  'peer D did not persist its first edit on the original identity');
  if (mode.startsWith('discard-peer')) {
    await closeEditor(peer);
    const backup = await crystal(h, peer, mode + '-peer-first');
    h.expect(same(book(backup).chapters, peerList) && body(backup, id)?.text === reflections
      && body(backup, still)?.text === body(c.start, still).text
      && !backup.stories.chapters.some((chapter) => [draft, again].includes(chapter.text)),
    'the other tab first backup revived the discarded words');
    await lantern(peer);
    await chapterList(h, peer, peerList, c.names, water);
    const peerWords = new Map([[id, reflections], [still, body(c.start, still).text]]);
    await chapterRows(h, peer, peerList, c.names, peerWords, water);
    h.expect((await changes(peer)).slice(before).filter((event) => event.type === 'complete').length === 1,
      'peer D path saved more than its first transaction');
  }
  if (different) c.held = body(c.start, ridge).text;
  c.words.set(id, reflections);
  if (!different) c.expected = [water, ridge];
}

async function peerTitle(c) {
  const { h, peer, water, ridge } = c;
  const peerTitle = 'The wider sky';
  const before = (await changes(peer)).length;
  await renameBook(c, peer, peerTitle);
  const titleSave = (await changes(peer)).slice(before).find((event) => event.type === 'complete');
  const titleDisk = await diskLinks(h, peer);
  h.expect(titleSave?.type === 'complete' && titleSave.story.id === book(c.start).id
    && titleSave.story.title === peerTitle && same(titleSave.story.chapters, [water, ridge])
    && titleSave.chapters.length === 0 && same(book(titleDisk).chapters, [water, ridge])
    && body(titleDisk, water)?.text === 'Above water', 'title-only peer changed chapter data');
}

async function firstBackup(c, mode) {
  const { h, page, peer, water, ridge } = c;
  await peer.bringToFront();
  let lineage;
  if (mode === 'backup-first') {
    await peer.evaluate(() => { window.interrupted = true; });
    const before = (await changes(peer)).length;
    await c.other.fill(reflections);
    const failedWrite = await firstWrite(c, peer, before, 'peer backup write did not finish its first transaction');
    lineage = [body(c.start, water).rev, failedWrite.chapters[0].rev];
    await h.poll(peer, () => mirrorRows(peer, water, reflections), (rows) => rows.length === 1
      && same(rows[0].bases, lineage), 'the peer mirror never took the failed revision');
    const mirrors = await mirrorRows(peer, water, reflections);
    h.expect(failedWrite.type === 'abort' && failedWrite.chapters[0].id === water
      && failedWrite.chapters[0].text === reflections
      && same(await liveWords(h, peer, water), [reflections]) && mirrors.length === 1 && mirrors[0].t?.[0] === '~'
      && same(mirrors[0].bases, lineage),
    'peer backup was not pending with its revision lineage');
    c.words.set(water, reflections);
    c.expected = [water, ridge];
  }
  await page.bringToFront();
  await close(page);
  await closeEditor(page);
  const source = await diskLinks(h, page);
  const actual = await crystal(h, page, mode);
  c.verify(actual);
  const afterExport = await diskLinks(h, page);
  h.expect(same(source.stories, afterExport.stories) && same(source.art, afterExport.art)
    && (mode !== 'backup-first' || body(actual, water)?.text === reflections
      && actual.stories.chapters.filter((chapter) => chapter.text === reflections).length === 1
      && await peer.evaluate(() => window.interrupted)
      && same((await mirrorRows(peer, water, reflections)).map((live) => [live.t?.[0], live.bases]), [['~', lineage]])),
  'Save Crystal changed the source disk or missed the pending edit');
  await peer.close();
  await transfer(c, actual);
  return false;
}

async function continueWater(c, mode) {
  const { h, page, water } = c;
  await row(c, page, water).click();
  const later = mode.includes('restore') ? finalWords : reflections;
  const continued = later + ' Two turned.';
  const current = page.getByRole('textbox', { name: 'Page, water', exact: true });
  await current.waitFor();
  h.expect(await current.inputValue() === later, 'did not open the later page version');
  const before = (await changes(page)).length;
  const beforeDisk = await diskLinks(h, page);
  const working = mode.endsWith('-write');
  if (working) await page.evaluate(() => { window.interrupted = false; });
  await current.fill(continued);
  c.words.set(water, continued);
  const write = await firstWrite(c, page, before, 'continuation did not finish its first transaction');
  if (working) {
    await saved(page);
    const afterWrite = await diskLinks(h, page);
    h.expect(write.type === 'complete' && same(write.story.chapters, c.expected)
      && write.chapters.some((ch) => ch.id === water && ch.text === continued)
      && same(write.story, book(afterWrite)) && same(body(afterWrite, water),
        write.chapters.find((chapter) => chapter.id === water)),
    'working continuation did not save the current identity');
  } else {
    const afterWrite = await diskLinks(h, page);
    h.expect(write.type === 'abort' && write.chapters[0].id === water && write.chapters[0].text === continued
      && !(await changes(page)).slice(before).some((event) => event.type === 'complete')
      && same(book(afterWrite).chapters, book(beforeDisk).chapters)
      && body(afterWrite, water)?.text === body(beforeDisk, water)?.text,
    'interrupted continuation changed the durable page or used the wrong identity');
  }
  c.active = water;
  await list(page);
  await pageIds(h, page, c.expected, c.names, water);
}

async function settle(c, mode) {
  const { h, page, water, ridge, drawings } = c;
  let count, recovery;
  const field = page.getByRole('textbox', { name: 'Page, ' + c.names.get(c.active), exact: true });
  h.expect(await field.inputValue() === (c.held ?? c.words.get(c.active)), 'wrong active words');
  const illustration = drawings.get(c.active);
  if (illustration) {
    await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
      (ink) => same(ink, signature(illustration === c.mint.id ? c.mint : c.blue)), 'wrong active illustration');
  } else h.expect(!await page.locator('.st-pic-thumb img[src]').count(), 'copy inherited an illustration');
  if (!mode.startsWith('overlap')) {
    if (mode.startsWith('discard-peer') || mode === 'restore' || /-edit-/.test(mode)) {
      const reads = (await changes(page)).length;
      await closeEditor(page);
      const pending = await verifyFiles(h, page, c.verify, 'pending');
      await profile(h, async (fresh) => {
        await bring(h, fresh, pending, 'transfer');
        c.verify(await diskLinks(h, fresh));
        await verifyFiles(h, fresh, c.verify, 'pending-fresh');
      });
      await page.bringToFront();
      const back = c.expected.includes(water) ? await editor(page) : (await s.firstEditor(page), field);
      h.expect(await back.inputValue() === c.words.get(back === field ? c.active : water), 'reopened a removed draft');
      h.expect((await changes(page)).length === reads, 'reading triggered recovery');
    }
    if (mode.endsWith('-write') || ['move-undo-recover', 'undo', 'plain-undo-recover', 'restore-pending']
      .includes(mode)) {
      await saved(page);
    } else {
      await page.locator('.st-state.is-off').waitFor();
      h.expect(!(await commits(page)).length, 'recovered before the chosen save');
    }
    await page.evaluate(() => { window.interrupted = false; });
    if (mode === 'peer') {
      count = (await changes(page)).length;
      await field.fill(finalWords);
      await waitText(h, page, ridge, finalWords);
      c.words.set(ridge, finalWords);
      recovery = await firstWrite(c, page, count, 'the recovery edit did not finish its first transaction');
      const current = await diskLinks(h, page);
      h.expect(recovery.type === 'complete' && same(recovery.story.chapters, c.expected)
        && c.expected.every((id) => body(current, id)?.text === c.words.get(id)), 'the recovery edit lost a chapter');
    } else {
      c.wanted = rename;
      count = (await changes(page)).length;
      await renameBook(c, page, c.wanted);
      recovery = (await changes(page))[count];
      const current = await diskLinks(h, page);
      h.expect(recovery?.type === 'complete' && recovery.story.title === c.wanted
        && same(recovery.story.chapters, c.expected) && same(book(current).chapters, c.expected)
        && (mode !== 'read-failure-title' || !recovery.chapters.some((chapter) => chapter.id === water)
          && body(current, water)?.text === 'Above water')
        && c.expected.every((id) => body(current, id)?.text === c.words.get(id)),
      'title recovery lost the chosen chapter version');
    }
  }
  await saved(page);
  const finalWrite = recovery ?? (await commits(page)).at(-1);
  const disk = await diskLinks(h, page);
  h.expect((!recovery || (await changes(page)).length === count + 1) && same(finalWrite.story, book(disk))
    && finalWrite.chapters.every((chapter) => same(chapter, body(disk, chapter.id)))
    && same(finalWrite.story.chapters, c.expected) && finalWrite.story.title === c.wanted,
  'wrong final recovery');
  for (const id of c.words.keys()) h.expect(!(await liveWords(h, page, id)).length, 'left a recovery mirror');
  h.expect(!mode.startsWith('discard-peer') || !(await mirrorRows(page, water, draft)).length,
    'the discarded mirror outlived recovery');
  await downloadText(h, page, c.wanted, c.expected.map((id) => [c.names.get(id), c.words.get(id)]));
}

async function closing(c, mode) {
  const { h, page, peer, water } = c;
  c.verify(await diskLinks(h, page));
  if (!peer.isClosed()) await peer.close();
  await closeEditor(page);
  const actual = await verifyFiles(h, page, c.verify, 'first');
  await page.reload();
  await h.reachHub(page);
  const cold = await diskLinks(h, page);
  c.verify(cold);
  h.expect(mode !== 'read-failure-title' || body(cold, water)?.text === 'Above water',
    'cold reopen lost the retained off-list words');
  await verifyFiles(h, page, c.verify, 'cold');
  await profile(h, async (fresh) => {
    await bring(h, fresh, actual, 'transfer');
    c.verify(await diskLinks(h, fresh));
    await verifyFiles(h, fresh, c.verify, 'fresh');
  });
}
