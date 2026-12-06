import { categoryKeyFromText, findProductCategory, sortStockCategories } from './stock-category.model';

describe('stock categories', () => {
  const cats = [
    { id: 'c0', key: 'protein_bar', name: 'Protein Bar' },
    { id: 'c1', key: 'protein', name: 'Protein & Tozlar' },
    { id: 'c2', key: 'drink', name: 'İçecek & Su' },
  ];

  it('prefers an exact match over a looser one', () => {
    expect(findProductCategory('protein', cats)?.id).toBe('c1');
    expect(findProductCategory('protein_bar', cats)?.id).toBe('c0');
    expect(findProductCategory('İçecek & Su', cats)?.id).toBe('c2');
    expect(findProductCategory('c2', cats)?.id).toBe('c2');
  });

  it('keeps the old loose matching for legacy values', () => {
    expect(findProductCategory('water', cats)?.id).toBe('c2');
    expect(findProductCategory('', cats)).toBeUndefined();
  });

  it('makes Turkish names into readable codes', () => {
    expect(categoryKeyFromText('İçecek & Su')).toBe('icecek_su');
    expect(categoryKeyFromText('Güç Ürünleri')).toBe('guc_urunleri');
  });

  it('sorts by order, then oldest first', () => {
    const sorted = sortStockCategories([
      { name: 'b', createdAt: '2026-12-02' },
      { name: 'a', createdAt: '2026-12-01' },
      { name: 'z', order: 1, createdAt: '2026-12-03' },
    ]);
    expect(sorted.map((c) => c.name)).toEqual(['z', 'a', 'b']);
  });
});
