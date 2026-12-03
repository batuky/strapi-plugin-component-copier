import { describe, it, expect } from 'vitest';
import { applyPastePlacement } from '../src/index';

describe('applyPastePlacement (Paste Placement mutator)', () => {
  it('supports bottom, top, and after-index placement for Dynamic Zones with __component attached immutably', () => {
    const existing = [
      { __component: 'sections.hero', heading: 'First' },
      { __component: 'sections.blog-slider', title: 'Second' },
    ];
    const incoming = { heading: 'Pasted Hero' };

    const bottom = applyPastePlacement({
      slotKind: 'dynamiczone',
      currentValue: existing,
      componentUid: 'sections.hero',
      componentData: incoming,
      placement: { mode: 'bottom' },
    });
    expect(bottom.ok).toBe(true);
    if (bottom.ok) {
      expect(bottom.insertedIndex).toBe(2);
      expect(bottom.nextValue).toEqual([
        { __component: 'sections.hero', heading: 'First' },
        { __component: 'sections.blog-slider', title: 'Second' },
        { __component: 'sections.hero', heading: 'Pasted Hero' },
      ]);
    }

    const top = applyPastePlacement({
      slotKind: 'dynamiczone',
      currentValue: existing,
      componentUid: 'sections.hero',
      componentData: incoming,
      placement: { mode: 'top' },
    });
    expect(top.ok).toBe(true);
    if (top.ok) {
      expect(top.insertedIndex).toBe(0);
      expect((top.nextValue as Array<Record<string, unknown>>)[0]).toEqual({
        __component: 'sections.hero',
        heading: 'Pasted Hero',
      });
    }

    const afterZero = applyPastePlacement({
      slotKind: 'dynamiczone',
      currentValue: existing,
      componentUid: 'sections.hero',
      componentData: incoming,
      placement: { mode: 'after', index: 0 },
    });
    expect(afterZero.ok).toBe(true);
    if (afterZero.ok) {
      expect(afterZero.insertedIndex).toBe(1);
      expect((afterZero.nextValue as Array<Record<string, unknown>>).map((x) => x['heading'] ?? x['title'])).toEqual([
        'First',
        'Pasted Hero',
        'Second',
      ]);
    }

    // Existing array not mutated
    expect(existing).toHaveLength(2);
  });

  it('inserts into Repeatable Component without __component and enforces max limit and index bounds', () => {
    const existing = [{ label: 'A' }, { label: 'B' }];

    const ok = applyPastePlacement({
      slotKind: 'repeatable',
      currentValue: existing,
      componentUid: 'elements.highlight',
      componentData: { label: 'C' },
      placement: { mode: 'after', index: 0 },
      max: 3,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.insertedIndex).toBe(1);
      expect(ok.nextValue).toEqual([{ label: 'A' }, { label: 'C' }, { label: 'B' }]);
      expect(ok.insertedItem).not.toHaveProperty('__component');
    }

    const atMax = applyPastePlacement({
      slotKind: 'repeatable',
      currentValue: existing,
      componentUid: 'elements.highlight',
      componentData: { label: 'C' },
      placement: { mode: 'bottom' },
      max: 2,
    });
    expect(atMax.ok).toBe(false);
    if (!atMax.ok) {
      expect(atMax.reason).toBe('MAX_LIMIT_REACHED');
    }

    const badIndex = applyPastePlacement({
      slotKind: 'repeatable',
      currentValue: existing,
      componentUid: 'elements.highlight',
      componentData: { label: 'C' },
      placement: { mode: 'after', index: 5 },
    });
    expect(badIndex.ok).toBe(false);
    if (!badIndex.ok) {
      expect(badIndex.reason).toBe('INVALID_PLACEMENT_INDEX');
    }
  });

  it('requires explicit overwrite confirmation for populated Single Component slots and allows empty ones directly', () => {
    const emptySingle = applyPastePlacement({
      slotKind: 'single',
      currentValue: null,
      componentUid: 'meta.metadata',
      componentData: { metaTitle: 'New Meta' },
      placement: { mode: 'overwrite' },
    });
    expect(emptySingle.ok).toBe(true);
    if (emptySingle.ok) {
      expect(emptySingle.insertedIndex).toBeNull();
      expect(emptySingle.nextValue).toEqual({ metaTitle: 'New Meta' });
      expect(emptySingle.insertedItem).not.toHaveProperty('__component');
    }

    const blockedOverwrite = applyPastePlacement({
      slotKind: 'single',
      currentValue: { metaTitle: 'Old Meta' },
      componentUid: 'meta.metadata',
      componentData: { metaTitle: 'New Meta' },
      placement: { mode: 'overwrite' },
      confirmOverwrite: false,
    });
    expect(blockedOverwrite.ok).toBe(false);
    if (!blockedOverwrite.ok) {
      expect(blockedOverwrite.reason).toBe('OVERWRITE_CONFIRMATION_REQUIRED');
    }

    const confirmedOverwrite = applyPastePlacement({
      slotKind: 'single',
      currentValue: { metaTitle: 'Old Meta' },
      componentUid: 'meta.metadata',
      componentData: { metaTitle: 'New Meta' },
      placement: { mode: 'overwrite' },
      confirmOverwrite: true,
    });
    expect(confirmedOverwrite.ok).toBe(true);
    if (confirmedOverwrite.ok) {
      expect(confirmedOverwrite.nextValue).toEqual({ metaTitle: 'New Meta' });
    }
  });
});
