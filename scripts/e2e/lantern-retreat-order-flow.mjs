import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as same } from 'node:util';
import { pick } from './art-eraser-glow.e2e.mjs';
import { button, otherTab } from './lantern-retreat.e2e.mjs';
import { across, lantern, records, start } from './lantern-retreat-crystal.e2e.mjs';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { diskLinks, leaveReader, readSky, signature, thumbnailInk } from './lantern-retreat-recovery.e2e.mjs';
import {
  closeEditor, draft, editor, finalWords, liveWords, profile, reflections, waitText,
} from './lantern-retreat-choices.e2e.mjs';
import { crystal, settings } from './newer-save-safety.e2e.mjs';

import * as s from './lantern-retreat-order-support.mjs';
const {
  book, body, title, kept, rename, saved, close, list, pages, pageIds, chapterList, chapterRows,
  restoredPeer, freshPath, choose, original, observe, failNextChapterRead,
  failLocalEnumeration, restoreLocalEnumeration, changes, commits, mirrorRows,
  newer, preview, verifyFiles, holdOrder, downloadText,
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

export async function returning(h, mode) {
  const { file, blue, mint } = await original(h, false);
  const [water, ridge] = book(file).chapters;
  const notes = book(file).notes;
  const drawings = new Map([[water, mint.id], [ridge, blue.id]]);
  const action = ['move', 'ridge', 'water', 'undo', 'move-undo', 'move-undo-revert',
    'move-undo-recover'].includes(mode);
  const ordinaryUndo = mode.startsWith('plain-undo');
  const undoRevert = mode === 'plain-undo-revert';
  const undoRecover = mode === 'plain-undo-recover';
  const ordinaryRestore = mode === 'restore-pending';
  const restoreInterrupted = mode === 'restore';
  const overlap = mode.startsWith('overlap');
  const discard = mode.startsWith('discard');
  const backup = ['backup-first', 'backup-control'].includes(mode);
  const peerD = mode === 'discard-peer' || mode.startsWith('discard-peer-edit-');
  const continuation = /^discard-(peer|restore)-edit-(failed|write)$/.test(mode);
  const readFailure = mode.startsWith('read-failure');
  const download = mode.startsWith('title');
  await profile(h, async (page, errors) => {
    await bring(h, page, file, 'start');
    await lantern(page);
    if (download) {
      await (await editor(page, true)).fill('Beyond the bridge');
      await waitText(h, page, notes, 'Beyond the bridge');
      await closeEditor(page);
    }
    const box = await editor(page);
    const peer = await otherTab(h, page.context(), errors);
    await h.reachHub(peer);
    const other = await editor(peer);
    const start = await diskLinks(h, peer);
    const words = new Map(start.stories.chapters.map((c) => [c.id, c.text]));
    const names = new Map([[water, 'water'], [ridge, 'ridge']]);
    const selectPage = (on, id, ids = expected) => on.locator('.st-chrow-b').nth(ids.indexOf(id));
    let expected = [water, ridge], wanted = book(file).title;
    const verify = (f) => {
      const s = book(f);
      h.expect(!f.incomplete && s.title === wanted && same(s.chapters, expected) && s.notes === notes
        && f.stories.chapters.length === words.size && same(s.drawings, Object.fromEntries(drawings))
        && [...words].every(([id, text]) => body(f, id)?.text === text && body(f, id).story === s.id)
        && [blue, mint].every((m) => same(f.art.find((a) => a.id === m.id)?.strokes, m.strokes)),
      'wrong accessible chapters, retained bodies, title or drawings');
    };
    await observe(h, peer, restoreInterrupted);
    await page.bringToFront();
    await observe(h, page, !download && !restoreInterrupted);
    let failedRevision;
    const renameBook = async (tab, value) => {
      await title(tab).fill(value);
      await title(tab).press('Enter');
      await h.poll(tab, () => diskLinks(h, tab), (f) => book(f).title === value, 'missing title');
    };
    const remove = async (tab, name) => {
      await button(tab, 'Remove ' + name).click();
      await button(tab, 'Remove ' + name).waitFor({ state: 'detached' });
      await button(tab.locator('.dq-toast'), 'Undo').waitFor();
      if (tab === page && name === 'water' && failedRevision) {
        const mirrors = await mirrorRows(tab, water, draft);
        h.expect(mirrors.some((live) => live.bases.at(-1) === failedRevision
          && (live.t?.[0] === '!' || live.discarded === failedRevision)),
        'removal did not mark the failed editor revision');
      }
    };
    if (download) {
      await peer.bringToFront();
      await renameBook(peer, rename);
      const [edit] = await commits(peer);
      h.expect(!edit.chapters.length && same(edit.story.chapters, expected), 'peer also edited chapters');
      await page.bringToFront();
      wanted = rename;
      if (mode === 'title-local') {
        wanted = 'The sky above';
        await renameBook(page, wanted);
      }
      h.expect((await changes(page)).length === Number(mode === 'title-local'), 'unexpected local save');
      await downloadText(h, page, wanted, [
        ['water', 'Above water'], ['ridge', 'Above ridge'], ['Notes for this story', 'Beyond the bridge'],
      ]);
    } else {
      if (action) {
        await peer.bringToFront();
        await list(peer);
        await remove(peer, 'water');
        h.expect(same((await commits(peer))[0].story.chapters, [ridge]), 'removal did not land first');
        await page.bringToFront();
      }
      if (action || discard || overlap || ordinaryUndo || ordinaryRestore) {
        await box.fill(draft);
        await page.locator('.st-state.is-off').waitFor();
        const [b] = await changes(page);
        failedRevision = b.chapters[0].rev;
        const mirrors = await mirrorRows(page, water, draft);
        h.expect(b.type === 'abort' && b.chapters[0].text === draft && b.chapters[0].id === water
          && same(await liveWords(h, page, water), [draft]) && mirrors.length === 1
          && same(mirrors[0].bases, [body(start, water).rev, failedRevision]),
        'failed editor lost its exact revision lineage');
      }
      await list(page);
      const initialOrder = action ? [ridge, water] : [water, ridge];
      await pageIds(h, page, initialOrder, names, water);
      let active = water;
      if (action) {
        words.set(water, draft);
        active = mode === 'water' || mode === 'undo' ? ridge : water;
        if (mode === 'move' || mode.startsWith('move-undo')) {
          const beforeMove = (await changes(page)).length;
          await button(page, 'Move water up').click();
          await page.locator('.st-chrow:first-child.is-cur').waitFor();
          await h.poll(page, () => changes(page), (events) => events.length > beforeMove,
            'Move did not finish its first transaction');
          const move = (await changes(page)).slice(beforeMove)[0];
          const moveDisk = await diskLinks(h, page);
          h.expect(move.type === 'abort' && same(move.story.chapters, [water, ridge])
            && same(book(moveDisk).chapters, [ridge]) && body(moveDisk, water)?.text === 'Above water',
          'interrupted Move changed the durable order or version');
          if (mode !== 'move') {
            const beforeRemove = (await changes(page)).length;
            await remove(page, 'water');
            await h.poll(page, () => changes(page), (events) => events.length > beforeRemove,
              'Remove did not finish its first transaction');
            const removal = (await changes(page)).slice(beforeRemove)[0];
            const removalDisk = await diskLinks(h, page);
            h.expect(removal.type === 'abort' && same(removal.story.chapters, [ridge])
              && same(book(removalDisk).chapters, [ridge]) && body(removalDisk, water)?.text === 'Above water',
            'interrupted Remove changed the durable order or version');
            expected = [ridge];
            await pageIds(h, page, expected, names, ridge);
            const beforeUndo = (await changes(page)).length;
            if (mode === 'move-undo-recover') await page.evaluate(() => { window.interrupted = false; });
            await button(page.locator('.dq-toast'), 'Undo').click();
            await h.poll(page, () => changes(page), (events) => events.length > beforeUndo,
              'Undo did not finish its first transaction');
            const undo = (await changes(page)).slice(beforeUndo)[0];
            const undoDisk = await diskLinks(h, page);
            const undoMirrors = await mirrorRows(page, water, draft);
            h.expect(undo.type === (mode === 'move-undo-recover' ? 'complete' : 'abort')
              && same(undo.story.chapters, [water, ridge])
              && same(book(undoDisk).chapters, mode === 'move-undo-recover' ? [water, ridge] : [ridge])
              && body(undoDisk, water)?.text === (mode === 'move-undo-recover' ? draft : 'Above water')
              && (mode === 'move-undo-recover' ? !undoMirrors.length : undoMirrors.some((live) =>
                live.bases.at(-1) === failedRevision && live.t?.[0] !== '!'
                && live.discarded !== failedRevision)),
            'Undo did not preserve the current page identity and version');
            await selectPage(page, water).waitFor();
            expected = [water, ridge];
            active = ridge;
            await pageIds(h, page, expected, names, ridge);
            if (mode === 'move-undo-revert') {
              await selectPage(page, water).click();
              const reverted = page.getByRole('textbox', { name: 'Page, water', exact: true });
              await reverted.waitFor();
              await reverted.fill('Above water');
              await page.locator('.st-state.is-off').waitFor();
              words.set(water, 'Above water');
              await list(page);
              await selectPage(page, ridge).click();
              active = ridge;
            }
          }
        } else {
          if (mode === 'undo') {
            const live = (await mirrorRows(page, water, draft))[0];
            const raw = await page.evaluate((key) => localStorage.getItem(key), live.key);
            const before = await diskLinks(h, page);
            const beforeEvents = await changes(page);
            await failLocalEnumeration(page);
            await button(page, 'Remove water').click();
            await page.getByText('The chapter could not be removed. Try again.', { exact: true }).waitFor();
            h.expect(await selectPage(page, water, initialOrder).isVisible()
              && !await page.locator('.dq-toast').getByRole('button', { name: 'Undo' }).count()
              && await page.evaluate((key) => localStorage.getItem(key), live.key) === raw
              && same(book(await diskLinks(h, page)), book(before)) && same(await changes(page), beforeEvents),
            'Remove changed the story or mirror when storage enumeration failed');
            await restoreLocalEnumeration(page);
          }
          const beforeActualRemove = (await changes(page)).length;
          const beforeActualDisk = await diskLinks(h, page);
          await remove(page, mode === 'ridge' ? 'ridge' : 'water');
          await h.poll(page, () => changes(page), (events) => events.length > beforeActualRemove,
            'Remove did not finish its first transaction');
          const removal = (await changes(page)).slice(beforeActualRemove)[0];
          const afterRemoveDisk = await diskLinks(h, page);
          h.expect(removal.type === 'abort' && same(removal.story.chapters, [active])
            && same(book(afterRemoveDisk).chapters, book(beforeActualDisk).chapters)
            && body(afterRemoveDisk, water)?.text === body(beforeActualDisk, water)?.text,
          'interrupted Remove changed the durable story or page version');
          expected = [active];
          await pageIds(h, page, expected, names, active);
          h.expect(await button(page, 'Remove ' + names.get(active)).isDisabled(), 'last chapter can be removed');
          if (mode === 'undo') {
            const beforeUndo = (await changes(page)).length;
            const live = (await mirrorRows(page, water, draft))[0];
            await page.evaluate(() => { window.interrupted = false; });
            await failLocalEnumeration(page);
            await button(page.locator('.dq-toast'), 'Undo').click();
            await h.poll(page, () => changes(page), (events) => events.length > beforeUndo,
              'Undo did not finish its first transaction');
            await selectPage(page, water, [ridge, water]).waitFor();
            const undone = (await changes(page)).slice(beforeUndo).find((event) => event.type === 'complete');
            const restored = await diskLinks(h, page);
            const mirror = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), live.key);
            h.expect(undone?.story && same(undone.story.chapters, [ridge, water])
              && same(book(restored).chapters, [ridge, water]) && body(restored, water)?.text === draft
              && mirror?.text === draft && mirror.t?.[0] === '~' && mirror.discarded === undefined,
            'Undo did not restore the exact page and live words under failing enumeration');
            await restoreLocalEnumeration(page);
            expected = [ridge, water];
            active = ridge;
            await pageIds(h, page, expected, names, ridge);
          }
        }
        const attempts = await changes(page);
        const recovered = mode === 'move-undo-recover' || mode === 'undo';
        const failed = attempts.filter((e) => e.type === 'abort');
        const live = mode === 'move-undo-revert' ? 'Above water' : draft;
        const disk = await diskLinks(h, page);
        const diskOrder = book(disk).chapters;
        const diskBody = body(disk, water)?.text;
        const result = attempts.at(-1);
        h.expect(failed.length >= 2 && (recovered ? result.type === 'complete' : result.type === 'abort')
          && (!recovered || same(result.story.chapters, expected) && diskBody === live)
          && same(result.story.chapters, expected)
          && same(await liveWords(h, page, water), recovered && mode !== 'undo' ? [] : [live])
          && same(diskOrder, recovered ? expected : [ridge]), 'wrong failed chapter action');
      } else {
        if (ordinaryUndo) {
          await remove(page, 'water');
          expected = [ridge];
          await pageIds(h, page, expected, names, ridge);
          if (undoRecover) {
            const before = (await changes(page)).length;
            await page.evaluate(() => { window.interrupted = false; });
            await close(page);
            wanted = 'A keeps the place';
            await renameBook(page, wanted);
            const recovery = (await changes(page)).slice(before).find((event) =>
              event.type === 'complete' || event.type === 'abort');
            const recoveredDisk = await diskLinks(h, page);
            h.expect(recovery?.type === 'complete' && same(recovery.story.chapters, [ridge])
              && recovery.chapters.some((c) => c.id === water && c.text === draft)
              && same(book(recoveredDisk).chapters, [ridge]) && body(recoveredDisk, water)?.text === draft
              && !(await liveWords(h, page, water)).length,
            'recovery did not keep the removed words off the list');
          }
          const beforeUndo = (await changes(page)).length;
          await button(page.locator('.dq-toast'), 'Undo').click();
          await h.poll(page, () => changes(page), (events) => events.length > beforeUndo,
            'Undo did not finish its first transaction');
          const undoEvents = (await changes(page)).slice(beforeUndo);
          const undo = undoEvents[0];
          const undoDisk = await diskLinks(h, page);
          if (undoRecover) {
            h.expect(undo.type === 'complete' && same(undo.story.chapters, [water, ridge])
              && same(book(undoDisk).chapters, [water, ridge]) && body(undoDisk, water)?.text === draft
              && !(await liveWords(h, page, water)).length, 'successful Undo kept its recovery mirror');
          } else {
            const mirrors = await mirrorRows(page, water, draft);
            h.expect(undo.type === 'abort' && same(undo.story.chapters, [water, ridge])
              && same(book(undoDisk).chapters, [ridge]) && body(undoDisk, water)?.text === 'Above water'
              && mirrors.some((live) => live.bases.at(-1) === failedRevision
                && live.t?.[0] !== '!' && live.discarded !== failedRevision),
            'interrupted Undo did not reinstate the live revision in memory');
          }
          expected = [water, ridge]; words.set(water, undoRevert ? 'Above water' : draft);
          if (undoRecover) await list(page);
          await selectPage(page, water).waitFor();
          await pageIds(h, page, expected, names, ridge);
          await selectPage(page, water).click();
          const restored = page.getByRole('textbox', { name: 'Page, water', exact: true });
          await restored.waitFor();
          if (undoRevert) {
            await restored.fill('Above water');
            await page.locator('.st-state.is-off').waitFor();
            words.set(water, 'Above water');
          } else h.expect(await restored.inputValue() === draft, 'Undo lost the interrupted words');
          await list(page);
          await selectPage(page, ridge).click();
          active = ridge;
        } else if (ordinaryRestore) {
          expected = [water, ridge];
          active = water;
          await pageIds(h, page, expected, names, water);
        } else if (overlap) {
          await page.evaluate(() => { window.interrupted = false; });
          await holdOrder(h, page);
        } else {
          if (backup) await page.evaluate(() => { window.interrupted = false; });
          const beforeRemoval = (await changes(page)).length;
          if (readFailure) {
            await failNextChapterRead(page, water);
            await button(page, 'Remove water').click();
            await selectPage(page, water).waitFor({ state: 'detached' });
            await button(page.locator('.dq-toast'), 'Undo').waitFor();
            const trace = await page.evaluate(({ chapter, owner }) => {
              const { readFailure: failure, readFailureStart: start, reads } = window;
              return { failure, failed: reads[failure?.index], owner: reads.slice(start, failure?.index)
                .find((r) => r.store === 'stories' && r.state === 'success' && r.story?.id === owner
                  && r.story.chapters.includes(chapter)) };
            }, { chapter: water, owner: book(start).id });
            h.expect(trace.failure?.id === water && trace.failure.aborted && trace.failed?.store === 'chapters'
              && trace.failed.key === water && trace.failed.mode === 'readonly' && trace.failed.state === 'error'
              && trace.failed.error === 'AbortError' && trace.owner && trace.owner.order < trace.failed.order,
            'Remove skipped successful owner-list validation before its failed chapter read');
          } else await remove(page, 'water');
          await pageIds(h, page, [ridge], names, ridge);
          const removalEvents = (await changes(page)).slice(beforeRemoval);
          const last = removalEvents.find((event) => event.type === 'complete' || event.type === 'abort');
          const savedPage = await diskLinks(h, page);
          if (readFailure) {
            h.expect(!removalEvents.length && same(savedPage.stories, start.stories)
              && body(savedPage, water)?.text === 'Above water',
            'failed chapter read changed the retained off-list version');
          } else {
            h.expect(last.story.id === book(start).id
              && (backup ? last.type === 'complete' && same(book(savedPage).chapters, [ridge])
              : last.type === 'abort' && same(savedPage.stories, start.stories))
              && same(last.story.chapters, [ridge]), 'removal was not interrupted');
          }
          expected = [ridge];
          if (!backup) await close(page);
        }
        await peer.bringToFront();
        if (mode === 'backup-first') {
          await peer.evaluate(() => { window.interrupted = true; });
          const beforeFailedWrite = (await changes(peer)).length;
          await other.fill(reflections);
          await peer.locator('.st-state.is-off').waitFor();
          await h.poll(peer, () => changes(peer), (events) => events.length > beforeFailedWrite,
            'peer backup write did not finish its first transaction');
          const failedWrite = (await changes(peer)).slice(beforeFailedWrite).find((event) =>
            event.type === 'complete' || event.type === 'abort');
          const mirrors = await mirrorRows(peer, water, reflections);
          h.expect(failedWrite.type === 'abort' && failedWrite.chapters[0].id === water
            && failedWrite.chapters[0].text === reflections
            && same(await liveWords(h, peer, water), [reflections]) && mirrors.some((live) =>
              same(live.bases, [body(start, water).rev, failedWrite.chapters[0].rev])),
          'peer backup was not pending with its revision lineage');
          words.set(water, reflections);
          expected = [water, ridge];
        } else if (mode === 'backup-control') {
          expected = [ridge];
        } else if (mode === 'read-failure-title') {
          const peerTitle = 'The wider sky';
          const before = (await changes(peer)).length;
          await renameBook(peer, peerTitle);
          const titleSave = (await changes(peer)).slice(before).find((event) => event.type === 'complete');
          const titleDisk = await diskLinks(h, peer);
          h.expect(titleSave?.type === 'complete' && titleSave.story.id === book(start).id
            && titleSave.story.title === peerTitle && same(titleSave.story.chapters, [water, ridge])
            && titleSave.chapters.length === 0 && same(book(titleDisk).chapters, [water, ridge])
            && body(titleDisk, water)?.text === 'Above water', 'title-only peer changed chapter data');
          expected = [ridge];
        } else if (ordinaryRestore || restoreInterrupted || mode.startsWith('discard-restore-edit-')) {
          const target = ordinaryRestore ? page : peer;
          if (ordinaryRestore) {
            await selectPage(page, water).click();
            const pending = page.getByRole('textbox', { name: 'Page, water', exact: true });
            h.expect(await pending.inputValue() === draft && same(await liveWords(h, page, water), [draft]),
              'Restore started without the pending edit');
          }
          await closeEditor(target);
          const q = await newer(h, file, water);
          h.expect(same(book(q).chapters, [water, ridge]) && body(q, water)?.id === water
            && body(q, water).updated > body(start, water).updated, 'Q is not newer on the original identity');
          await target.bringToFront();
          const beforeRestore = await diskLinks(h, target);
          const beforeEvents = (await changes(target)).length;
          const status = await preview(h, target, q, beforeRestore, restoreInterrupted);
          const restoreEvents = (await changes(target)).slice(beforeEvents);
          const restoreEvent = restoreEvents.find((event) => event.type === 'complete' || event.type === 'abort');
          const displaced = restoreEvent?.chapters.find((chapter) => chapter.id !== water
            && chapter.id !== ridge && chapter.text === 'Above water');
          const pendingCopy = restoreEvent?.chapters.find((chapter) => chapter.id !== water
            && chapter.id !== ridge && chapter.text === draft);
          const displacedId = displaced?.id;
          const pendingId = pendingCopy?.id;
          const restoredIds = ordinaryRestore
            ? [water, displacedId, pendingId, ridge] : [water, displacedId, ridge];
          h.expect(status.includes('Restored') && restoreEvent?.story
            && same(restoreEvent.story.chapters, restoredIds)
            && displacedId && restoreEvent.chapters.some((chapter) => chapter.id === water
              && chapter.text === finalWords)
            && (ordinaryRestore
              ? pendingId && restoreEvent.chapters.some((chapter) => chapter.id === pendingId
                && chapter.text === draft)
              : !restoreEvent.chapters.some((chapter) => chapter.text === draft)),
          'Restore first transaction lost a planned chapter identity or version');
          expected = restoredIds;
          names.set(displacedId, kept);
          words.set(water, finalWords);
          words.set(displacedId, 'Above water');
          if (ordinaryRestore) {
            names.set(pendingId, kept);
            words.set(pendingId, draft);
          }
          active = water;
          const restored = await diskLinks(h, target);
          if (restoreInterrupted) {
            h.expect(restoreEvent.type === 'abort' && same(restored.stories, beforeRestore.stories)
              && same(book(restored).chapters, [water, ridge])
              && body(restored, water)?.text === 'Above water' && !body(restored, displacedId),
            'interrupted Restore changed disk before recovery');
            await lantern(target);
            await chapterList(h, target, expected, names, water);
            await chapterRows(h, target, expected, names,
              new Map([[water, finalWords], [displacedId, 'Above water'], [ridge, 'Above ridge']]), water);
            await close(target);
            await target.evaluate(() => { window.interrupted = false; });
            wanted = rename;
            const beforeRecovery = (await changes(target)).length;
            await renameBook(target, wanted);
            const recoveryEvents = (await changes(target)).slice(beforeRecovery);
            const recovery = recoveryEvents.find((event) => event.type === 'complete' || event.type === 'abort');
            const recovered = await diskLinks(h, target);
            h.expect(recovery?.type === 'complete' && same(recovery.story.chapters, expected)
              && same(book(recovered).chapters, expected) && body(recovered, water)?.text === finalWords
              && body(recovered, displacedId)?.text === 'Above water'
              && !book(recovered).drawings?.[displacedId] && !body(recovered, pendingId),
            'Restore recovery did not persist the in-memory Q state');
            const actual = await verifyFiles(h, target, verify, 'restore-recovered');
            await target.reload();
            await h.reachHub(target);
            verify(await diskLinks(h, target));
            await verifyFiles(h, target, verify, 'restore-cold');
            await profile(h, async (fresh) => {
              await bring(h, fresh, actual, 'transfer');
              verify(await diskLinks(h, fresh));
              await verifyFiles(h, fresh, verify, 'restore-fresh');
            });
            await peer.close();
            await closeEditor(page);
            return;
          }
          h.expect(restoreEvent.type === 'complete' && same(restoreEvent.story.chapters, expected)
            && same(book(restored).chapters, expected) && same(restoreEvent.story, book(restored))
            && restoreEvent.chapters.every((chapter) => same(chapter, body(restored, chapter.id)))
            && book(restored).notes === notes && same(book(restored).drawings, Object.fromEntries(drawings))
            && body(restored, notes)?.text === body(beforeRestore, notes)?.text
            && body(restored, water)?.text === finalWords && body(restored, displacedId)?.text === 'Above water'
            && body(restored, ridge)?.text === 'Above ridge' && !book(restored).drawings?.[displacedId]
            && restored.stories.chapters.filter((chapter) => chapter.text === draft).length
              === (ordinaryRestore ? 1 : 0)
            && restored.stories.chapters.filter((chapter) => chapter.text === 'Above water').length === 1
            && restored.stories.chapters.filter((chapter) => chapter.text === finalWords).length === 1
            && (!ordinaryRestore || body(restored, pendingId)?.text === draft
              && !book(restored).drawings?.[pendingId]),
          'Restore first snapshot lost a planned winner, original page or explicit drawing');
          if (ordinaryRestore) {
            await verifyFiles(h, target, verify, 'restore-first');
            await chapterList(h, target, expected, names, water);
            await chapterRows(h, target, expected, names, words, water);
          } else {
            await restoredPeer(h, target, expected, names, water, ridge, displacedId, verify);
            await selectPage(target, water).click();
          }
        } else if (mode === 'discard') {
          expected = [ridge]; words.set(water, draft);
        } else if (!ordinaryUndo) {
          const different = mode === 'other';
          if (different) {
            await list(peer);
            await selectPage(peer, ridge).click();
            expected = [ridge];
          }
          const id = different ? ridge : water;
          const beforePeerEdit = (await changes(peer)).length;
          await (different ? peer.getByRole('textbox', { name: 'Page, ridge' }) : other).fill(reflections);
          await waitText(h, peer, id, reflections);
          await h.poll(peer, () => changes(peer), (events) => events.length > beforePeerEdit,
            'peer edit did not finish its first transaction');
          const peerEvents = (await changes(peer)).slice(beforePeerEdit);
          const d = peerEvents.find((event) =>
            event.type === 'complete' || event.type === 'abort');
          h.expect(d.type === 'complete' && d.story.rev === book(start).rev && d.chapters[0].text === reflections
            && d.chapters[0].id === id, 'peer edit changed the order revision');
          const peerDisk = await diskLinks(h, peer);
          h.expect(same(book(peerDisk).chapters, expected) && body(peerDisk, id)?.text === reflections
            && body(peerDisk, water)?.id === water && body(peerDisk, ridge)?.text === 'Above ridge'
            && d.story.id === book(peerDisk).id && same(d.story.chapters, expected)
            && book(peerDisk).notes === notes && same(book(peerDisk).drawings, Object.fromEntries(drawings))
            && d.chapters.some((chapter) => chapter.id === id && chapter.text === reflections)
            && !d.chapters.some((chapter) => chapter.text === draft),
          'peer D did not persist its first edit on the original identity');
          if (peerD) {
            await closeEditor(peer);
            await chapterList(h, peer, expected, names, water);
            words.set(id, reflections);
            await chapterRows(h, peer, expected, names, words, water);
            h.expect(peerEvents.filter((event) => event.type === 'complete').length === 1,
              'peer D path saved more than its first transaction');
          }
          words.set(id, reflections);
          if (readFailure) expected = [water, ridge];
        }
        if (!backup) await peer.close();
        await page.bringToFront();
        if (backup) {
          await close(page);
          await closeEditor(page);
          const source = await diskLinks(h, page);
          const actual = await crystal(h, page, mode);
          verify(actual);
          const afterExport = await diskLinks(h, page);
          h.expect(same(source.stories, afterExport.stories) && same(source.art, afterExport.art)
            && (mode !== 'backup-first' || body(actual, water)?.text === reflections
              && await peer.evaluate(() => window.interrupted)
              && (await mirrorRows(peer, water, reflections)).some((live) => live.t?.[0] === '!')),
          'Save Crystal changed the source disk or missed the pending edit');
          await peer.close();
          await profile(h, async (fresh) => {
            await bring(h, fresh, actual, 'transfer');
            await freshPath(h, fresh, verify, expected, names, 'transfer', true);
            await fresh.reload();
            await h.reachHub(fresh);
            await freshPath(h, fresh, verify, expected, names, 'cold');
          });
          return;
        }
        if (overlap) {
          let observed;
          if (mode === 'overlap-refresh') {
            await button(page, 'Rename ridge').click();
            await page.locator('.st-rename').press('Escape');
            await button(page, 'Rename ' + kept).waitFor();
            const reads = await page.evaluate(() => window.pageReads);
            observed = reads.find((r) => ![water, ridge, notes].includes(r.id) && r.text === undefined)?.id;
            if (observed) names.set(observed, kept);
            await pageIds(h, page, [water, observed, ridge], names, observed);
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
          names.set(copy.id, kept);
          words.set(copy.id, draft);
          expected = [ridge, water, copy.id];
          active = copy.id;
          await pageIds(h, page, expected, names, active);
        } else if (mode !== 'peer') await list(page);
      }
      if (mode !== 'peer') {
        await pageIds(h, page, expected, names, active);
        if (continuation) {
          await selectPage(page, water).click();
          const later = mode.includes('restore') ? finalWords : reflections;
          const continued = later + ' Two turned.';
          const current = page.getByRole('textbox', { name: 'Page, water', exact: true });
          await current.waitFor();
          h.expect(await current.inputValue() === later, 'did not open the later page version');
          const before = (await changes(page)).length;
          const beforeDisk = await diskLinks(h, page);
          if (mode.endsWith('-write')) await page.evaluate(() => { window.interrupted = false; });
          await current.fill(continued);
          words.set(water, continued);
          if (mode.endsWith('-write')) {
            await saved(page);
            const write = (await changes(page)).slice(before).find((event) =>
              event.type === 'complete' || event.type === 'abort');
            const afterWrite = await diskLinks(h, page);
            h.expect(write.type === 'complete' && same(write.story.chapters, expected)
              && write.chapters.some((c) => c.id === water && c.text === continued)
              && same(write.story, book(afterWrite)) && same(body(afterWrite, water),
                write.chapters.find((chapter) => chapter.id === water)),
              'working continuation did not save the current identity');
          } else {
            await h.poll(page, () => changes(page), (events) => events.length > before,
              'interrupted continuation did not finish its first transaction');
            const afterEvents = (await changes(page)).slice(before);
            const write = afterEvents.find((event) => event.type === 'complete' || event.type === 'abort');
            const afterWrite = await diskLinks(h, page);
            h.expect(write.type === 'abort' && write.chapters[0].id === water
              && write.chapters[0].text === continued && !afterEvents.some((event) => event.type === 'complete')
              && same(book(afterWrite).chapters, book(beforeDisk).chapters)
              && body(afterWrite, water)?.text === body(beforeDisk, water)?.text,
            'interrupted continuation changed the durable page or used the wrong identity');
          }
          active = water;
          await list(page);
          await pageIds(h, page, expected, names, water);
        }
        await close(page);
      }
      const field = page.getByRole('textbox', { name: 'Page, ' + names.get(active), exact: true });
      h.expect(await field.inputValue() === words.get(active), 'wrong active words');
      const illustration = drawings.get(active);
      if (illustration) {
        await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
          (ink) => same(ink, signature(illustration === mint.id ? mint : blue)), 'wrong active illustration');
      } else h.expect(!await page.locator('.st-pic-thumb img[src]').count(), 'copy inherited an illustration');
      if (!overlap) {
        if (mode === 'discard-peer' || mode === 'restore' || continuation) {
          const reads = (await changes(page)).length;
          await closeEditor(page);
          await verifyFiles(h, page, verify, 'pending');
          h.expect(await (await editor(page)).inputValue() === words.get(water), 'reopened the removed draft');
          h.expect((await changes(page)).length === reads, 'reading triggered recovery');
        }
        if (continuation && mode.endsWith('-write')) {
          await saved(page);
        } else if (mode === 'move-undo-recover' || mode === 'undo' || undoRecover) {
          await saved(page);
        } else {
          await page.locator('.st-state.is-off').waitFor();
          h.expect(!(await commits(page)).length, 'recovered before the chosen save');
        }
        await page.evaluate(() => { window.interrupted = false; });
        if (mode === 'peer') {
          await field.fill(finalWords);
          await waitText(h, page, ridge, finalWords);
          words.set(ridge, finalWords);
        } else {
          wanted = rename;
          const before = (await changes(page)).length;
          await renameBook(page, wanted);
          const recovery = (await changes(page)).slice(before).find((event) =>
            event.type === 'complete' || event.type === 'abort');
          const current = await diskLinks(h, page);
          h.expect(recovery.type === 'complete' && recovery.story.title === wanted
            && same(recovery.story.chapters, expected) && same(book(current).chapters, expected)
            && (mode !== 'read-failure-title' || !recovery.chapters.some((chapter) => chapter.id === water)
              && body(current, water)?.text === 'Above water')
            && expected.every((id) => body(current, id)?.text === words.get(id)),
          'title recovery lost the chosen chapter version');
        }
      }
      await saved(page);
      const writes = await commits(page);
      const finalWrite = writes.at(-1);
      const disk = await diskLinks(h, page);
      h.expect(same(finalWrite.story, book(disk))
        && finalWrite.chapters.every((chapter) => same(chapter, body(disk, chapter.id)))
        && same(finalWrite.story.chapters, expected) && finalWrite.story.title === wanted,
      'wrong final recovery');
      for (const id of words.keys()) h.expect(!(await liveWords(h, page, id)).length, 'left a recovery mirror');
      await downloadText(h, page, wanted, expected.map((id) => [names.get(id), words.get(id)]));
    }
    verify(await diskLinks(h, page));
    if (!peer.isClosed()) await peer.close();
    await closeEditor(page);
    const actual = await verifyFiles(h, page, verify, 'first');
    await page.reload();
    await h.reachHub(page);
    const cold = await diskLinks(h, page);
    verify(cold);
    h.expect(mode !== 'read-failure-title' || body(cold, water)?.text === 'Above water',
      'cold reopen lost the retained off-list words');
    await verifyFiles(h, page, verify, 'cold');
    await profile(h, async (fresh) => {
      await bring(h, fresh, actual, 'transfer');
      verify(await diskLinks(h, fresh));
      await verifyFiles(h, fresh, verify, 'fresh');
    });
  });
}
