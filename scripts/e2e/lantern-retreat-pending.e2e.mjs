import { isDeepStrictEqual as same } from 'node:util';
import { button, otherTab } from './lantern-retreat.e2e.mjs';
import { lantern } from './lantern-retreat-crystal.e2e.mjs';
import { bring } from './lantern-retreat-illustrations.e2e.mjs';
import { blue, clearBackup, diskLinks, mint, signature, thumbnailInk } from './lantern-retreat-recovery.e2e.mjs';
import {
  closeEditor, draft, editor, failEdit, finalWords, interruptRead, liveWords, pick, profile, readRows,
  reflections, sky, start, waitText,
} from './lantern-retreat-choices.e2e.mjs';
import { crystal, restore } from './newer-save-safety.e2e.mjs';

const row = (file, id) => file.stories.chapters.find((c) => c.id === id);
const title = 'The sky at dusk';
const saved = (page) => page.locator('.st-state:not(.is-off)', { hasText: 'Saved on this device' }).waitFor();

async function checkFiles(h, page, verify, name, stored) {
  const file = await crystal(h, page, name);
  if (stored) h.expect(same(sky(file).chapters, sky(stored).chapters)
    && same(file.stories.chapters, stored.stories.chapters), 'download changed stored bodies or order');
  const backup = await clearBackup(h, page, name + '-clear');
  for (const f of [file, backup]) {
    h.expect(!f.incomplete && !f.drafts.length && same(sky(f).chapters, sky(file).chapters), 'incomplete story');
    verify(f);
    const s = sky(f);
    for (const id of [...s.chapters, s.notes]) {
      const c = row(f, id);
      h.expect(c?.story === s.id && c.kind === (id === s.notes ? 'notes' : 'page'), 'missing or foreign page');
    }
  }
  await profile(h, async (fresh) => {
    await bring(h, fresh, file, name + '-transfer');
    await fresh.reload();
    await h.reachHub(fresh);
    const disk = await diskLinks(h, fresh);
    h.expect(same(sky(disk).chapters, sky(file).chapters), 'transfer changed the chapter ids');
    const pages = verify(disk);
    await readRows(h, fresh, { pages }, sky(disk).chapters.map((id) => row(disk, id)));
    verify(await crystal(h, fresh, name + '-fresh'));
  });
  await lantern(page);
  const book = stored ?? file;
  const pages = verify(book);
  await readRows(h, page, { pages }, sky(book).chapters.map((id) => row(book, id)));
}

async function finish(h, page, verify) {
  const disk = await diskLinks(h, page);
  verify(disk);
  await checkFiles(h, page, verify, 'committed', disk);
  await page.reload();
  await h.reachHub(page);
  const cold = await diskLinks(h, page);
  h.expect(same(cold.stories, disk.stories), 'storage changed on cold open');
  verify(cold);
  await checkFiles(h, page, verify, 'cold', cold);
}

async function files(h, notes) {
  return profile(h, async (page) => {
    const seed = start(h, false);
    sky(seed).chapters.reverse();
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    const key = notes ? sky(await diskLinks(h, page)).notes : 'water';
    const files = [];
    for (const text of ['First light', reflections, draft]) {
      const box = await editor(page, notes);
      await box.fill(text);
      await waitText(h, page, key, text);
      await closeEditor(page);
      files.push(await crystal(h, page, 'source-' + files.length));
      await lantern(page);
    }
    const [o, p, q] = files.map((file) => row(file, key));
    h.expect(o.updated < p.updated && p.updated < q.updated, 'source edits out of order');
    return files;
  });
}

async function trace(h, page) {
  await page.evaluate((db) => {
    const open = IDBDatabase.prototype.transaction;
    const events = window.storyEvents = [];
    const get = IDBObjectStore.prototype.get;
    window.readRevisions = [];
    IDBObjectStore.prototype.get = function (key) {
      const req = get.call(this, key);
      if (this.transaction.db.name === db && this.name === 'chapters') {
        req.addEventListener('success', (e) => {
          if (e.isTrusted && req.result) window.readRevisions.push(req.result.rev);
        });
      }
      return req;
    };
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = open.apply(this, args);
      if (this.name === db && tx.objectStoreNames.contains('chapters')) {
        for (const type of ['abort', 'complete']) tx.addEventListener(type, (e) => {
          if (e.isTrusted) events.push(tx.mode + ' ' + type);
        });
      }
      return tx;
    };
  }, h.SAVE + '.story');
}

async function unavailable(h, page, file) {
  await page.evaluate((db) => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const req = get.call(this, key), tx = this.transaction;
      if (tx.db.name === db && this.name === 'stories' && tx.objectStoreNames.contains('chapters')) tx.abort();
      return req;
    };
    window.allowReads = () => { IDBObjectStore.prototype.get = get; };
  }, h.SAVE + '.story');
  const start = await page.evaluate(() => window.storyEvents.length);
  const status = await restore(h, page, file);
  await page.evaluate(() => window.allowReads());
  await page.waitForFunction((at) => window.storyEvents.length >= at + 3, start);
  const events = await page.evaluate((at) => window.storyEvents.slice(at), start);
  h.expect(status.includes('this visit only')
    && same(events, ['readonly abort', 'readwrite abort', 'readonly abort']), 'Restore read through the outage');
}

async function restores(h, notes, mode) {
  const [o, p, q] = await files(h, notes);
  const key = notes ? sky(o).notes : 'water';
  const edit = mode === 'save';
  const verify = (file) => {
    const s = sky(file), ids = [...s.chapters, s.notes];
    const words = notes ? ['Above water', 'Above ridge', 'First light', reflections, draft]
      : [edit ? finalWords : draft, ...(edit ? [] : [reflections]), 'First light', 'Above ridge', ''];
    h.expect(s.notes === sky(o).notes && s.chapters[0] === 'water' && new Set(ids).size === words.length
      && s.chapters[notes ? 1 : s.chapters.length - 1] === 'ridge' && ids.length === words.length
      && ids.every((id) => row(file, id)?.story === s.id)
      && file.stories.chapters.length === words.length && same(ids.map((id) => row(file, id)?.text), words)
      && same(s.drawings, { water: mint.id }) && s.choices.water.at === sky(o).choices.water.at
      && s.choices.water.picture === sky(o).choices.water.picture, 'wrong restored history or illustration');
    return { water: mint };
  };
  await profile(h, async (page) => {
    await bring(h, page, o, 'original');
    const disk = await diskLinks(h, page);
    await trace(h, page);
    const original = row(disk, key);
    const hidden = mode === 'hidden';
    const interrupted = hidden || mode === 'again' || mode === 'recover';
    if (interrupted) await unavailable(h, page, p);
    else if (mode === 'healthy') await bring(h, page, p, 'middle');
    else await interruptRead(h, page, p, 'sky', true);
    if (interrupted) {
      if (!hidden) {
        await lantern(page);
        const field = await editor(page, notes);
        h.expect(await field.inputValue() === reflections, 'the middle edit was not opened');
        await page.locator('.st-state.is-off').waitFor();
        await closeEditor(page);
      }
      const reads = () => page.evaluate((rev) => window.readRevisions.filter((r) => r === rev).length, original.rev);
      const seen = await reads();
      h.expect(hidden ? seen === 0 : seen > 0, 'wrong access to the original');
      if (mode === 'recover') await bring(h, page, q, 'recovered');
      else {
        await unavailable(h, page, q);
        h.expect(await reads() === seen && same((await diskLinks(h, page)).stories, disk.stories),
          'the second outage exposed or changed the original');
        await checkFiles(h, page, verify, 'before-title');
        const opened = await editor(page, notes);
        h.expect(await opened.inputValue() === draft, 'the first readable editor lost the newest chapter');
        await page.locator('.st-state.is-off').waitFor();
        h.expect(await reads() > seen, 'the original never became readable');
        await page.locator('.st-title').fill(title);
        await saved(page);
        await closeEditor(page);
        h.expect(sky(await diskLinks(h, page)).title === title, 'pending history was not saved by the title');
      }
      const writes = await page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
      const failed = mode === 'recover' ? 1 : 2;
      h.expect(same(writes, [...Array(failed).fill('readwrite abort'), 'readwrite complete']), 'wrong commit order');
      await finish(h, page, verify);
      return;
    }
    if (edit) await page.evaluate((db) => {
      const get = IDBObjectStore.prototype.get;
      window.blocked = 0;
      IDBObjectStore.prototype.get = function (id) {
        const req = get.call(this, id), tx = this.transaction;
        if (tx.db.name === db && this.name === 'chapters' && id === 'water') {
          if (tx.mode === 'readwrite') IDBObjectStore.prototype.get = get;
          else {
            tx.addEventListener('abort', (e) => { if (e.isTrusted) window.blocked++; });
            tx.abort();
          }
        }
        return req;
      };
    }, h.SAVE + '.story');
    await lantern(page);
    await page.locator('.dq-tile--story').click();
    await page.locator('.st-row', { hasText: 'The sky' }).click();
    const water = page.getByRole('textbox', { name: 'Page, water', exact: true });
    await water.waitFor();
    if (notes) await page.getByRole('radio', { name: 'Notes' }).click();
    const box = notes ? page.getByRole('textbox', { name: 'Notes for this story' }) : water;
    if (edit) await page.waitForFunction(() => window.blocked > 0);
    h.expect(await box.inputValue() === reflections, 'middle version did not open');
    if (mode !== 'healthy') await page.locator('.st-state.is-off').waitFor();
    if (mode === 'outage') h.expect(same(row(await diskLinks(h, page), key), original), 'middle file committed');
    if (edit) {
      await box.fill(finalWords);
      await saved(page);
      await waitText(h, page, key, finalWords);
      const writes = await page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
      h.expect(same(writes, ['readwrite abort', 'readwrite complete']), 'a save preceded the continuation');
      await page.getByRole('button', { name: /^Change drawing/ }).waitFor();
      await closeEditor(page);
    } else {
      await closeEditor(page);
      if (mode === 'healthy') {
        await bring(h, page, q, 'last');
        const writes = await page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
        h.expect(same(writes, ['readwrite complete', 'readwrite complete']), 'healthy Restore did not commit twice');
      }
      else {
        await interruptRead(h, page, q, 'sky', false);
        const events = await page.evaluate(() => window.storyEvents);
        const last = events.lastIndexOf('readwrite abort');
        h.expect(same(events.filter((x) => x.startsWith('readwrite')), ['readwrite abort', 'readwrite abort'])
          && events[events.indexOf('readwrite abort') + 1] === 'readonly abort'
          && events[last + 1] === 'readonly complete' && same((await diskLinks(h, page)).stories, disk.stories),
          'wrong restore or recovery transaction order');
        await checkFiles(h, page, verify, 'interim');
        await editor(page, notes);
        await page.locator('.st-title').fill(title);
        await saved(page);
        await closeEditor(page);
        h.expect(sky(await diskLinks(h, page)).title === title, 'title did not commit the pending versions');
      }
    }
    await finish(h, page, verify);
  });
}

async function conflict(h, mode, remove = false) {
  await profile(h, async (page, errors) => {
    const seed = start(h, false);
    seed.art.push({ ...blue, id: 'pebble' });
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    const box = await editor(page);
    const other = await otherTab(h, page.context(), errors);
    await h.reachHub(other);
    const second = await editor(other);
    const mirror = mode === 'mirror' || mode === 'alone';
    const outage = ['outage', 'continue', 'backup'].includes(mode);
    await trace(h, page);
    if (mirror) await failEdit(h, page, box, 'water');
    if (mode !== 'alone') {
      await second.fill(reflections);
      await waitText(h, other, 'water', reflections);
    }
    const before = await diskLinks(h, other);
    await other.close();
    await page.bringToFront();
    const picture = !mirror && !remove;
    let choice;
    const verify = (file, text = mode === 'continue' ? finalWords : draft) => {
      const s = sky(file), kid = s.chapters[2];
      const original = sky(before).choices.water;
      h.expect(s.choices.water.at === original.at && s.choices.water.picture === original.picture
        && s.drawings.water === mint.id && s.notes === sky(before).notes && row(file, 'ridge').text === 'Above ridge',
        'the independent illustration or another page changed');
      if (mode === 'alone') {
        h.expect(same(s.chapters, ['ridge', 'water']) && file.stories.chapters.length === 3
          && row(file, 'water').text === finalWords, 'continuing the original created a conflict');
      } else {
        h.expect(same(s.chapters, ['ridge', 'water', kid]) && file.stories.chapters.length === 4
          && row(file, 'water').text === reflections && row(file, kid)?.text === text
          && row(file, kid).title === 'water (kept copy)' && s.drawings[kid] === (picture ? 'pebble' : undefined),
          'lost or duplicated words, or picture on a different version');
        if (!mirror) {
          choice ??= s.choices[kid];
          h.expect(choice?.at > original.at && !!choice.picture === picture && s.choices[kid]?.at === choice.at
            && s.choices[kid].picture === choice.picture, 'lost or retimed the choice');
        }
      }
      return picture ? { water: mint, [kid]: blue } : { water: mint };
    };
    if (mirror) {
      await page.getByRole('radio', { name: 'Notes' }).click();
      await page.getByRole('textbox', { name: 'Notes for this story' }).waitFor();
      await page.getByRole('radio', { name: 'Page' }).click();
      h.expect(await box.inputValue() === (mode === 'alone' ? draft : reflections), 'wrong version after Notes');
      if (mode === 'alone') await box.fill(finalWords);
    } else {
      if (mode === 'early') {
        await page.evaluate(() => {
          document.addEventListener('input', (e) => { if (e.isTrusted) window.typedAt = e.timeStamp; }, { once: true });
          document.addEventListener('click', (e) => {
            if (e.isTrusted && e.target.closest('.st-pick, .st-picks .st-sheet-acts button')) {
              window.elapsed = e.timeStamp - window.typedAt;
            }
          }, true);
        });
        await box.fill(draft);
      } else await failEdit(h, page, box, 'water');
      if (outage) await page.evaluate((db) => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (s, ...args) {
          const req = put.call(this, s, ...args);
          if (this.transaction.db.name === db && this.name === 'stories' && s.id === 'sky') {
            IDBObjectStore.prototype.put = put;
            this.transaction.abort();
          }
          return req;
        };
      }, h.SAVE + '.story');
      await page.getByRole('button', { name: /^Change drawing/ }).click();
      if (remove) await button(page, 'Remove drawing').click();
      else await page.locator('.st-pick[data-piece="pebble"]').click();
      if (mode === 'early') h.expect(await page.evaluate(() => window.elapsed >= 0 && window.elapsed < 600),
        'the trusted choice missed the autosave interval');
      if (remove) await button(page, 'Add a drawing').waitFor();
      else await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
        (ink) => same(ink, signature(blue)), 'the edited page did not show blue');
      if (outage) {
        const writes = await page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
        h.expect(same(writes, ['readwrite abort', 'readwrite abort'])
          && same((await diskLinks(h, page)).stories, before.stories)
          && same(await liveWords(h, page, 'water'), [draft]), 'wrong failed saves or retired draft');
        await page.locator('.st-state.is-off').waitFor();
        if (mode === 'continue') await box.fill(finalWords);
        else {
          if (mode === 'backup') {
            await closeEditor(page);
            await checkFiles(h, page, verify, 'choice');
            await editor(page);
          }
          await page.locator('.st-write .st-title').fill(title);
        }
      }
    }
    if (!mirror) await h.poll(page, () => diskLinks(h, page), (file) => {
      const s = sky(file);
      return s.choices?.[s.chapters[2]]?.at > 0;
    }, 'the choice did not commit');
    await saved(page);
    const disk = await diskLinks(h, page);
    verify(disk);
    if (outage) {
      const writes = await page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
      h.expect(same(writes, ['readwrite abort', 'readwrite abort', 'readwrite complete']), 'unexpected recovery');
    }
    if (mode !== 'alone') h.expect(same(row(disk, 'water'), row(before, 'water')), 'the other edit changed');
    if (mode === 'outage' || mode === 'backup') h.expect(sky(disk).title === title, 'title did not commit the choice');
    if (!mirror && mode !== 'backup') {
      const copy = page.getByRole('textbox', { name: 'Page, water (kept copy)', exact: true });
      h.expect(await copy.inputValue() === (mode === 'continue' ? finalWords : draft), 'wrong active edit');
      await page.locator('.st-chbtn-t', { hasText: 'water (kept copy)' }).waitFor();
      if (remove) await button(page, 'Add a drawing').waitFor();
      else h.expect(same(await page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk), signature(blue)),
        'the kept page lost blue');
    }
    h.expect(!(await liveWords(h, page, 'water')).length, 'committed mirror left behind');
    await closeEditor(page);
    await finish(h, page, verify);
  });
}

async function laterEdit(h, mode, remove = false) {
  await profile(h, async (page, errors) => {
    const seed = start(h, false);
    seed.art.push({ ...blue, id: 'pebble' });
    await bring(h, page, seed, 'seed');
    await lantern(page);
    await pick(h, page, mint, 'water');
    const box = await editor(page);
    const other = await otherTab(h, page.context(), errors);
    await h.reachHub(other);
    const rival = await editor(other);
    const initial = await diskLinks(h, other);
    await page.bringToFront();
    await trace(h, page);
    await failEdit(h, page, box, 'water');
    await page.evaluate((db) => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (s, ...args) {
        const req = put.call(this, s, ...args);
        if (this.transaction.db.name === db && this.name === 'stories' && s.id === 'sky') this.transaction.abort();
        return req;
      };
      window.allowWrites = () => { IDBObjectStore.prototype.put = put; };
    }, h.SAVE + '.story');
    const allow = () => page.evaluate(() => window.allowWrites());
    const writes = () => page.evaluate(() => window.storyEvents.filter((x) => x.startsWith('readwrite')));
    const ink = async (drawing) => {
      if (!drawing) return button(page, 'Add a drawing').waitFor();
      await h.poll(page, () => page.locator('.st-pic-thumb img[src]').evaluate(thumbnailInk),
        (value) => same(value, signature(drawing)), 'wrong active picture');
    };
    await page.getByRole('button', { name: /^Change drawing/ }).click();
    if (remove) await button(page, 'Remove drawing').click();
    else await page.locator('.st-pick[data-piece="pebble"]').click();
    await ink(remove ? null : blue);
    const chosenBy = await page.evaluate(() => Date.now());
    if (mode === 'view') {
      await page.locator('.st-chbtn').click();
      const active = page.locator('.st-chrow-b[aria-current="true"] .st-chrow-t');
      h.expect(await active.textContent() === 'water', 'the pending editor moved before the competing edit');
      await page.locator('.st-chsheet .dq-sheet-x').click();
    }
    h.expect(same(await writes(), ['readwrite abort', 'readwrite abort']) && await box.inputValue() === draft
      && same((await diskLinks(h, other)).stories, initial.stories), 'the first edit or choice reached disk');
    await other.bringToFront();
    await rival.fill(reflections);
    await waitText(h, other, 'water', reflections);
    const before = await diskLinks(h, other);
    await other.close();
    await page.bringToFront();
    let current = reflections, choice, copy;
    const verify = (file) => {
      const s = sky(file), kid = s.chapters[2], original = sky(initial).choices.water;
      copy ??= kid;
      choice ??= s.choices[kid];
      h.expect(same(s.chapters, ['ridge', 'water', copy]) && file.stories.chapters.length === 4
        && s.notes === sky(initial).notes && row(file, s.notes)?.text === ''
        && row(file, 'ridge')?.text === 'Above ridge' && row(file, 'water')?.text === current
        && row(file, kid)?.text === draft && row(file, kid).title === 'water (kept copy)'
        && same(s.drawings, remove ? { water: mint.id } : { water: mint.id, [kid]: 'pebble' })
        && s.choices.water.at === original.at && s.choices.water.picture === original.picture
        && choice?.at > original.at && choice.at <= chosenBy && !!choice.picture !== remove
        && s.choices[kid]?.at === choice.at && s.choices[kid].picture === choice.picture,
        'wrong chapter, illustration, time or order after the second edit');
      return remove ? { water: mint } : { water: mint, [kid]: blue };
    };
    const late = mode === 'late';
    if (late || mode === 'resume') {
      await page.getByRole('radio', { name: 'Notes' }).click();
      await page.getByRole('textbox', { name: 'Notes for this story' }).waitFor();
      await page.getByRole('radio', { name: 'Page' }).click();
      await page.waitForFunction(() => window.storyEvents.filter((s) => s === 'readwrite abort').length === 3);
      h.expect(await box.inputValue() === reflections && same(await liveWords(h, page, 'water'), [draft]),
        'reopening did not preserve the independent draft');
      await ink(mint);
      if (!late) await allow();
      for (const text of ['Evening at the ford.', finalWords]) {
        const count = (await writes()).length;
        await box.fill(text);
        await page.waitForFunction((n) => window.storyEvents.filter((s) => s.startsWith('readwrite')).length > n,
          count);
        current = text;
        if (late) {
          await page.locator('.st-state.is-off').waitFor();
          const live = await page.evaluate((prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix))
            .map((key) => JSON.parse(localStorage.getItem(key)).text).sort(), h.SAVE + '.story.live.');
          h.expect(same(live, [draft, text].sort()), 'a pending mirror disappeared or duplicated');
        } else {
          await waitText(h, page, 'water', text);
          verify(await diskLinks(h, page));
        }
        h.expect(await box.inputValue() === text, 'autosave redirected the open Water page');
        await ink(mint);
      }
    } else {
      h.expect(await box.inputValue() === draft, 'another tab replaced the editor');
      await ink(remove ? null : blue);
    }
    await closeEditor(page);
    if (mode !== 'resume') {
      await checkFiles(h, page, verify, 'pending');
      h.expect(same((await diskLinks(h, page)).stories, before.stories), 'a view committed the pending pages');
      await allow();
      await page.locator('.dq-tile--story').click();
      await page.locator('.st-row', { hasText: 'The sky' }).click();
      await page.getByRole('textbox', { name: 'Page, ridge', exact: true }).waitFor();
      await page.locator('.st-state.is-off').waitFor();
      await page.locator('.st-title').fill(title);
      await saved(page);
      await closeEditor(page);
      h.expect(sky(await diskLinks(h, page)).title === title, 'title did not commit');
    }
    const attempts = await writes();
    const aborted = late ? 5 : mode === 'resume' ? 3 : 2;
    const successful = mode === 'resume' ? 2 : 1;
    const expected = [...Array(aborted).fill('readwrite abort'), ...Array(successful).fill('readwrite complete')];
    h.expect(same(attempts, expected)
      && await page.evaluate((prefix) => !Object.keys(localStorage).some((key) => key.startsWith(prefix)),
        h.SAVE + '.story.live.'), 'wrong native save order or leftover mirror');
    await finish(h, page, verify);
  });
}

async function titleAction(h, action) {
  await profile(h, async (page, errors) => {
    const notes = action === 'notes';
    await bring(h, page, start(h, false), 'seed');
    await lantern(page);
    const box = await editor(page);
    const id = notes ? sky(await diskLinks(h, page)).notes : 'water';
    let field = box;
    if (notes) {
      await box.press('Control+a');
      h.expect(await page.locator('.st-mode--polish').isEnabled(), 'missing initial selection');
      await page.getByRole('radio', { name: 'Notes' }).click();
      field = page.getByRole('textbox', { name: 'Notes for this story' });
    }
    const other = await otherTab(h, page.context(), errors);
    await h.reachHub(other);
    await (await editor(other, notes)).fill(reflections);
    await waitText(h, other, id, reflections);
    await other.close();
    await failEdit(h, page, field, id);
    await page.evaluate((db) => {
      const open = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = open.apply(this, args);
        if (this.name === db && tx.mode === 'readwrite' && tx.objectStoreNames.contains('stories')) {
          IDBDatabase.prototype.transaction = open;
          tx.addEventListener('complete', (e) => {
            e.stopImmediatePropagation();
            window.releaseTitle = () => tx.oncomplete(e);
          });
        }
        return tx;
      };
    }, h.SAVE + '.story');
    await page.locator('.st-write .st-title').fill(title);
    if (action === 'read') {
      await button(page, 'More').click();
      await page.getByRole('menuitem', { name: 'Read', exact: true }).click();
    } else await page.locator('.st-chbtn').click();
    await page.waitForFunction(() => !!window.releaseTitle);
    await page.evaluate(() => window.releaseTitle());
    const disk = await diskLinks(h, page), kid = sky(disk).chapters[2];
    h.expect(sky(disk).title === title && row(disk, kid)?.text === draft && row(disk, id).text === reflections,
      'title lost a version');
    if (action === 'read') {
      const section = page.locator('.st-read-ch[data-id="' + kid + '"]');
      await h.settled(page, '.st-read-ch');
      h.expect(await section.locator('.st-read-text').textContent() === draft
        && await section.evaluate((el) => el.getBoundingClientRect().top < innerHeight / 3
          && el.previousElementSibling.getBoundingClientRect().bottom < innerHeight / 3), 'reader opened elsewhere');
    } else {
      const label = await page.locator('.st-chrow-b[aria-current="true"] .st-chrow-t').textContent();
      h.expect(label === row(disk, kid).title, 'chapter list selected the old page');
      if (notes) h.expect(await page.locator('.st-mode--polish').isDisabled(), 'Notes inherited a selection');
    }
  });
}

export const scenarios = {
  'retreat-crystal-view-blue': (h) => laterEdit(h, 'view'),
  'retreat-crystal-view-remove': (h) => laterEdit(h, 'view', true),
  'retreat-crystal-no-view-blue': (h) => laterEdit(h, 'direct'),
  'retreat-crystal-no-view-remove': (h) => laterEdit(h, 'direct', true),
  'retreat-crystal-reopen-resume': (h) => laterEdit(h, 'resume'),
  'retreat-crystal-reopen-late': (h) => laterEdit(h, 'late'),
  'retreat-crystal-hidden-water': (h) => restores(h, false, 'hidden'),
  'retreat-crystal-hidden-notes': (h) => restores(h, true, 'hidden'),
  'retreat-crystal-again-water': (h) => restores(h, false, 'again'),
  'retreat-crystal-again-notes': (h) => restores(h, true, 'again'),
  'retreat-crystal-recovered-water': (h) => restores(h, false, 'recover'),
  'retreat-crystal-recovered-notes': (h) => restores(h, true, 'recover'),
  'retreat-crystal-title-read': (h) => titleAction(h, 'read'),
  'retreat-crystal-title-list': (h) => titleAction(h, 'list'),
  'retreat-crystal-notes-selection': (h) => titleAction(h, 'notes'),
  'retreat-crystal-picker-backup': (h) => conflict(h, 'backup'),
  'retreat-crystal-remove-backup': (h) => conflict(h, 'backup', true),
  'retreat-crystal-picker-outage': (h) => conflict(h, 'outage'),
  'retreat-crystal-remove-outage': (h) => conflict(h, 'outage', true),
  'retreat-crystal-picker-continue': (h) => conflict(h, 'continue'),
  'retreat-crystal-remove-continue': (h) => conflict(h, 'continue', true),
  'retreat-crystal-picker-early': (h) => conflict(h, 'early'),
  'retreat-crystal-remove-early': (h) => conflict(h, 'early', true),
  'retreat-crystal-remove-direct': (h) => conflict(h, 'direct', true),
  'retreat-crystal-mirror-return': (h) => conflict(h, 'mirror'),
  'retreat-crystal-mirror-continue': (h) => conflict(h, 'alone'),
  'retreat-crystal-restore-twice': (h) => restores(h, false, 'outage'),
  'retreat-crystal-restore-notes-twice': (h) => restores(h, true, 'outage'),
  'retreat-crystal-restore-twice-healthy': (h) => restores(h, false, 'healthy'),
  'retreat-crystal-restore-notes-healthy': (h) => restores(h, true, 'healthy'),
  'retreat-crystal-restore-first-save': (h) => restores(h, false, 'save'),
};
