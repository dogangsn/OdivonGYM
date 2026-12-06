import { foldText, matchesSearch, memberMatches } from './search-text';

describe('search-text (panel search rule)', () => {
  it('ignores case and Turkish letters', () => {
    expect(foldText('İsmail IŞIK Şükrü Gül Çağrı Öz')).toBe('ismail isik sukru gul cagri oz');
    expect(matchesSearch('ismail', 'İsmail Kaya')).toBeTrue();
    expect(matchesSearch('sukru', 'Şükrü Demir')).toBeTrue();
    expect(matchesSearch('isil', 'Işıl Ak')).toBeTrue();
    expect(matchesSearch('IŞIK', 'ışık')).toBeTrue();
    // What the old lowercase produced for "İ" still matches.
    expect(matchesSearch('İsmail'.toLowerCase(), 'İsmail')).toBeTrue();
  });

  it('needs every word, in any order', () => {
    expect(matchesSearch('yilmaz ahmet', 'Ahmet Can Yılmaz')).toBeTrue();
    expect(matchesSearch('yilmaz mehmet', 'Ahmet Can Yılmaz')).toBeFalse();
  });

  it('matches phones by digits whatever the format', () => {
    for (const stored of ['05551112233', '5551112233', '555 111 22 33', '+90 555 111 22 33']) {
      expect(matchesSearch('0555 111 22 33', stored)).withContext(stored).toBeTrue();
      expect(matchesSearch('5551112233', stored)).withContext(stored).toBeTrue();
      expect(matchesSearch('555 111', stored)).withContext(stored).toBeTrue();
      expect(matchesSearch('+905551112233', stored)).withContext(stored).toBeTrue();
    }
    expect(matchesSearch('5559998877', '05551112233')).toBeFalse();
  });

  it('memberMatches looks at name, e-mail, phone, national id, member number and card', () => {
    const member = { displayName: 'Ayşe Öztürk', email: 'ayse@ornek.com', phone: '0532 000 11 22', nationalId: '12345678901', memberNumber: '10042', rfidCardNumber: 'C-77' };
    expect(memberMatches('ayse ozturk', member)).toBeTrue();
    expect(memberMatches('5320001122', member)).toBeTrue();
    expect(memberMatches('1234567', member)).toBeTrue();
    expect(memberMatches('10042', member)).toBeTrue();
    expect(memberMatches('c-77', member)).toBeTrue();
    expect(memberMatches('', member)).toBeTrue();
    expect(memberMatches('mehmet', member)).toBeFalse();
  });
});
